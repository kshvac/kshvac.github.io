"""Public-only DigitalX market snapshot from the already installed SQL reader.

No API, credentials, orders, account records, CSV reads, network or scheduling.
This writes one bounded public JSON file locally for the existing publisher.
"""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import stat
import tempfile

SCHEMA = "DIGITALX_DIRECT_SQL_PUBLIC_V1"
SOURCE = "DIRECT_RAW_SQL"
COINS = ("BTC", "WLD")
MINUTE = 60_000
MAX_MINUTES = 1500
MAX_BYTES = 512 * 1024
TRUSTED = {"ACTUAL", "VERIFIED_NO_TRADE"}
QUALITIES = TRUSTED | {"UNKNOWN_GAP"}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def validate(doc, now_ms):
    require(isinstance(doc, dict) and set(doc) ==
            {"schema", "source", "cutoff", "generated_at", "coins"},
            "PUBLIC_SQL_SCHEMA")
    require(doc["schema"] == SCHEMA and doc["source"] == SOURCE,
            "PUBLIC_SQL_SOURCE")
    end = doc["cutoff"]
    stamp = doc["generated_at"]
    require(type(end) is int and end > 0 and end % MINUTE == 0 and
            end + MINUTE <= now_ms and isinstance(stamp, str) and stamp.endswith("Z"),
            "PUBLIC_SQL_CUTOFF")
    generated = int(datetime.fromisoformat(stamp).timestamp()*1000)
    require(end + MINUTE <= generated < end + 2*MINUTE and generated <= now_ms,
            "PUBLIC_SQL_GENERATED_TIME")
    require(isinstance(doc["coins"],dict) and set(doc["coins"]) == set(COINS),
            "PUBLIC_SQL_PAIR")
    timestamps = {}
    for coin in COINS:
        rows = doc["coins"][coin]
        require(isinstance(rows,list) and 0 < len(rows) <= MAX_MINUTES,
                "PUBLIC_SQL_ROWS")
        previous = 0
        for row in rows:
            require(isinstance(row,dict) and set(row) == {"timestamp","close","quality"},
                    "PUBLIC_SQL_ROW_FIELDS")
            ts, price, quality = row["timestamp"], row["close"], row["quality"]
            require(type(ts) is int and ts % MINUTE == 0 and
                    end - MAX_MINUTES*MINUTE < ts <= end and ts > previous and
                    quality in QUALITIES, "PUBLIC_SQL_ROW")
            require((type(price) in (float,int) and math.isfinite(price) and price > 0)
                    if quality in TRUSTED else price is None, "PUBLIC_SQL_PRICE")
            previous = ts
        require(previous == end and any(row["quality"] in TRUSTED for row in rows),
                "PUBLIC_SQL_END")
        timestamps[coin] = [row["timestamp"] for row in rows]
    require(timestamps["BTC"] == timestamps["WLD"], "PUBLIC_SQL_PAIR_TIME")
    return doc


def snapshot(payload, now, prior=None):
    now_ms = int(now.timestamp()*1000)
    end = payload["cutoff"]
    require(type(end) is int and end == (now_ms//MINUTE-1)*MINUTE,
            "PUBLIC_SQL_NOT_CURRENT")
    require(set(payload["pair"]) == set(COINS), "PUBLIC_SQL_PAIR")
    if prior is not None:
        validate(prior, now_ms)
        require(prior["cutoff"] <= end and
                datetime.fromisoformat(prior["generated_at"]) <= now, "PUBLIC_SQL_REWIND")
    out = {}
    for coin in COINS:
        rows = payload["pair"][coin]
        require([t for t,_ in rows] == list(range(end-181*MINUTE,end+MINUTE,MINUTE)),
                "PUBLIC_SQL_CURRENT_WINDOW")
        history = {row["timestamp"]:row for row in (prior["coins"][coin] if prior else [])
                   if row["timestamp"] > end-MAX_MINUTES*MINUTE}
        for t,(price,actual,quality,age) in rows:
            require(quality in QUALITIES and type(actual) is int and
                    actual == int(quality=="ACTUAL") and type(age) is int and age>=0 and
                    type(price) in (int,float) and math.isfinite(price) and price>0,
                    "PUBLIC_SQL_GRID_ROW")
            # Do not publish unknown/fabricated last prices.
            history[t] = {"timestamp":t,"close":price if quality in TRUSTED else None,
                          "quality":quality}
        out[coin] = [history[t] for t in sorted(history)]
    doc = {"schema":SCHEMA,"source":SOURCE,"cutoff":end,
           "generated_at":now.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z"),
           "coins":out}
    return validate(doc, now_ms)


def read_existing(path, now_ms):
    if not os.path.lexists(path):
        return None
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd,"rb") as f:
        s = os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid() and
                s.st_nlink == 1 and s.st_size <= MAX_BYTES, "PUBLIC_SQL_PRIOR_FILE")
        raw = f.read(MAX_BYTES+1)
    require(len(raw) <= MAX_BYTES,"PUBLIC_SQL_PRIOR_SIZE")
    return validate(json.loads(raw),now_ms)


def write_public(path, doc):
    data = json.dumps(doc,sort_keys=True,separators=(",",":"),allow_nan=False).encode()+b"\n"
    require(len(data) <= MAX_BYTES,"PUBLIC_SQL_SIZE")
    fd,tmp = tempfile.mkstemp(prefix=".direct-sql-market-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp,path)
        d=os.open(path.parent,os.O_RDONLY)
        try: os.fsync(d)
        finally: os.close(d)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)


def export(path):
    # Installed DU03 verifier pins the direct SQL stage, its manifest and
    # required pure modules. No trade entrypoint or exchange API is loaded.
    import i2_dual_sql_market as market
    home=Path.home()
    _,contract,storage,_,clock=market.verified(home)
    now=datetime.now(timezone.utc)
    end=clock.closed_minute()
    with closing(contract.open_read(home/"live-data-guard"/storage.NAME)) as db:
        checked=contract.check_payload(contract.capture_payload(db,end,now))
    require(clock.closed_minute()==end,"PUBLIC_SQL_WINDOW_CHANGED")
    require(path.is_absolute() and path.name=="direct-sql-market.json" and
            path.parent.is_dir() and path.parent.resolve()==path.parent,
            "PUBLIC_SQL_OUTPUT_PATH")
    before=read_existing(path,int(now.timestamp()*1000))
    doc=snapshot(checked,now,before)
    write_public(path,doc)
    return {"status":"DIRECT_SQL_PUBLIC_MARKET_EXPORTED","cutoff":end,
            "rows":{c:len(doc["coins"][c]) for c in COINS},
            "no_orders":True,"no_csv":True,"no_network":True}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--output",required=True,type=Path)
    args=p.parse_args()
    try: result=export(args.output)
    except (ValueError,OSError,KeyError,TypeError,AttributeError,ImportError) as e:
        reason=str(e)
        if not reason.isascii() or not reason.replace("_","").isalnum() or len(reason)>80:
            reason=type(e).__name__
        print(json.dumps({"status":"DIRECT_SQL_PUBLIC_MARKET_DEFERRED","reason":reason,
                          "no_orders":True,"no_csv":True}),flush=True)
        return 2
    print(json.dumps(result,sort_keys=True),flush=True)
    return 0


if __name__=="__main__":
    raise SystemExit(main())
