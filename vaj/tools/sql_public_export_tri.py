"""DU-ETH public market candidate. Read only existing SQL; never upload or trade.

Original DU09 two-coin snapshot remains the base. Optional ETH is derived from
its separate observation-only store. The CLI stages a separate preview file;
the currently installed DU09 publisher/cron is not changed.
"""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import stat

import sql_public_export as base

COINS=("BTC","WLD","ETH")
MINUTE=base.MINUTE

def need(ok,reason):
    if not ok: raise ValueError(reason)

def base_doc(doc):
    return {**{k:doc[k] for k in ("schema","source","cutoff","generated_at")}, "coins":{c:doc["coins"][c] for c in base.COINS}}

def validate(doc,now_ms):
    need(isinstance(doc,dict) and set(doc) in ({"schema","source","cutoff","generated_at","coins"},{"schema","source","cutoff","generated_at","coins","fills"}) and
         isinstance(doc["coins"],dict) and set(doc["coins"]) in (set(base.COINS),set(COINS)),
         "TRI_PUBLIC_SCHEMA")
    base.validate(base_doc(doc),now_ms)
    if "ETH" in doc["coins"]:
        rows=doc["coins"]["ETH"];end=doc["cutoff"]
        need(isinstance(rows,list) and 0<len(rows)<=base.MAX_MINUTES,"TRI_PUBLIC_ETH_ROWS")
        previous=0
        for r in rows:
            need(isinstance(r,dict) and set(r)=={"timestamp","close","quality"},"TRI_PUBLIC_ETH_FIELDS")
            ts,p,q=r["timestamp"],r["close"],r["quality"]
            need(type(ts) is int and ts%MINUTE==0 and
                 end-base.MAX_MINUTES*MINUTE<ts<=end and ts>previous and q in base.QUALITIES,
                 "TRI_PUBLIC_ETH_ROW")
            need((type(p) in (float,int) and math.isfinite(p) and p>0)
                 if q in base.TRUSTED else p is None,"TRI_PUBLIC_ETH_PRICE")
            previous=ts
        need(any(r["quality"] in base.TRUSTED for r in rows),"TRI_PUBLIC_ETH_VALID")
    if "fills" in doc:
        import sql_public_fill_markers as markers
        f=doc["fills"];generated=int(datetime.fromisoformat(doc["generated_at"]).timestamp()*1000)
        need(isinstance(f,dict) and set(f)==set(COINS) and all(isinstance(v,list) for v in f.values()) and sum(map(len,f.values()))<=markers.MAX_MARKERS,"PUBLIC_FILL_SCHEMA")
        for coin,rows in f.items():
            prev=(0,"")
            for r in rows:
                need(isinstance(r,dict) and set(r)=={"timestamp","side"} and type(r["timestamp"]) is int and r["side"] in ("BUY","SELL") and doc["cutoff"]-base.MAX_MINUTES*MINUTE<r["timestamp"]<=generated and (r["timestamp"],r["side"])>prev,"PUBLIC_FILL_ROW")
                prev=(r["timestamp"],r["side"])
    return doc

def prior_read(path,now_ms):
    if path is None or not os.path.lexists(path):return None
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,"rb") as f:
        st=os.fstat(f.fileno())
        need(stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid() and st.st_nlink==1
             and st.st_size<=base.MAX_BYTES,"TRI_PUBLIC_PRIOR")
        raw=f.read(base.MAX_BYTES+1)
    need(len(raw)<=base.MAX_BYTES,"TRI_PUBLIC_PRIOR")
    return validate(json.loads(raw),now_ms)

def snapshot(payload,now,prior,eth_points=None):
    now_ms=int(now.timestamp()*1000)
    if prior is not None:validate(prior,now_ms)
    doc=base.snapshot(payload,now,base_doc(prior) if prior else None)
    end=doc["cutoff"]
    eth={r["timestamp"]:r for r in (prior["coins"].get("ETH",[]) if prior else [])
         if r["timestamp"]>end-base.MAX_MINUTES*MINUTE}
    if eth_points is not None:
        ts=sorted(eth_points)
        need(0<len(ts)<=182 and ts[-1]==end and ts==list(range(ts[0],end+MINUTE,MINUTE)),
             "TRI_PUBLIC_ETH_WINDOW")
        for t in ts:
            p,a,q,age=eth_points[t]
            need(q in base.QUALITIES and type(a) is int and a==int(q=="ACTUAL") and
                 type(age) is int and age>=0 and type(p) in (float,int) and
                 math.isfinite(p) and p>0,"TRI_PUBLIC_ETH_GRID")
            eth[t]={"timestamp":t,"close":p if q in base.TRUSTED else None,"quality":q}
    # Last verified ETH history may remain older than BTC/WLD cutoff. Never
    # fabricate a current point, and the chart displays its own latest time.
    if eth and any(r["quality"] in base.TRUSTED for r in eth.values()):
        doc["coins"]["ETH"]=[eth[t] for t in sorted(eth)]
    return validate(doc,now_ms)

def check_private(p,directory):
    s=p.lstat()
    need((stat.S_ISDIR(s.st_mode) if directory else stat.S_ISREG(s.st_mode)) and
         s.st_uid==os.getuid() and not s.st_mode&0o077 and p.resolve()==p,
         "TRI_PUBLIC_ETH_PRIVATE")
    if not directory:need(s.st_nlink==1 and s.st_size<1024*1024,"TRI_PUBLIC_ETH_FILE")

def eth_root(home,store):
    outer=home/"live-data-guard/eth-observation-v1"
    root=outer/store.NAME
    for p in (outer,root):check_private(p,True)
    marker=outer/"enabled.json";module=outer/"i2_eth_observer.py"
    for p in (marker,module):check_private(p,False)
    need(json.loads(marker.read_bytes())=={"schema":"ETH_OBSERVATION_ONLY",
         "module_sha":hashlib.sha256(module.read_bytes()).hexdigest()},"TRI_PUBLIC_ETH_MARKER")
    return root

def checkpoint(db):
    rows=db.execute("SELECT coin,candle_us,candle_sha,ticker_us,ticker_sha FROM capture_checkpoint").fetchall()
    need(len(rows)==1 and rows[0][0]=="ETH","TRI_PUBLIC_ETH_SCOPE")
    return rows[0][1:]

def eth_window(db,end,now_us,raw):
    before=checkpoint(db);co,_,to,_=before
    need(co<=now_us and (co//1000//MINUTE-1)*MINUTE==end,"TRI_PUBLIC_ETH_CANDLE_STALE")
    need(0<=now_us-to<=120_000_000,"TRI_PUBLIC_ETH_QUOTE_STALE")
    try:
        db.execute("BEGIN")
        # Observation can have less than 3h history. Use only minutes with
        # preceding observed ticker evidence; do not invent earlier no-trades.
        earliest=db.execute("SELECT observed_us FROM raw_ticker WHERE coin='ETH' ORDER BY observed_us LIMIT 1").fetchone()
        need(earliest is not None,"TRI_PUBLIC_ETH_TICKER_EMPTY")
        first=max(end-181*MINUTE,((earliest[0]+MINUTE*1000-1)//(MINUTE*1000))*MINUTE)
        need(first<=end,"TRI_PUBLIC_ETH_HISTORY_SHORT")
        previous=db.execute("SELECT ts,payload,observed_us FROM raw_candle_current WHERE coin='ETH' AND ts<=? ORDER BY ts DESC LIMIT 1",(first,)).fetchone()
        rows=db.execute("SELECT ts,payload,observed_us FROM raw_candle_current WHERE coin='ETH' AND ts>? AND ts<=? ORDER BY ts",(first,end)).fetchall()
        need(previous is not None and first-previous[0]<=raw.MAX_PREDECESSOR_MINUTES*MINUTE,
             "TRI_PUBLIC_ETH_CANDLE_PREDECESSOR")
        rows.insert(0,previous)
        b=first*1000
        prev=db.execute("SELECT observed_us,traded_ms,price,bid,ask FROM raw_ticker WHERE coin='ETH' AND observed_us<=? ORDER BY observed_us DESC LIMIT 1",(b,)).fetchone()
        ticks=db.execute("SELECT observed_us,traded_ms,price,bid,ask FROM raw_ticker WHERE coin='ETH' AND observed_us>? AND observed_us<=? ORDER BY observed_us LIMIT ?",(b,now_us,raw.MAX_TICKERS+1)).fetchall()
        need(prev is not None and len(ticks)<=raw.MAX_TICKERS,"TRI_PUBLIC_ETH_TICK_WINDOW")
        ticks.insert(0,prev)
        need(all(r[2]<=now_us for r in rows),"TRI_PUBLIC_ETH_FUTURE_REVISION")
        window=dict(candles=[(t,dict(zip(raw.FIELDS,json.loads(p)))) for t,p,_ in rows],
                    tickers=ticks,candle_predecessor_present=True,ticker_predecessor_present=True)
        db.commit()
    except BaseException:
        db.rollback();raise
    need(checkpoint(db)==before and ticks[-1][0]==to,"TRI_PUBLIC_ETH_CAPTURE_CHANGED")
    return first,window

def read_eth(home,contract,store,raw,grid,end,now):
    from unittest.mock import patch
    with closing(contract.open_read(eth_root(home,store))) as db:
        first,window=eth_window(db,end,raw.utc_us(now),raw)
    # Existing reviewed quality/grid function is reused; only the available
    # observation history width is narrowed locally in this one process.
    with patch.object(raw,"WINDOW",(end-first)//MINUTE+1):
        return grid.grid_one(window,end)

def verified(home):
    import i2_dual_sql_market as market
    from research import i2_direct_sql_raw as raw,i2_direct_sql_grid as grid,i2_direct_sql_channels as channels
    m,contract,storage,_,clock=market.verified(home)
    stage=home/"i2-observation"/market.STAGE
    for mod in (raw,grid,channels):
        p=Path(mod.__file__).resolve();n="research/"+p.name
        need(p==stage/n and hashlib.sha256(p.read_bytes()).hexdigest()==m["research"][n],
             "TRI_PUBLIC_MODULE_SCOPE")
    return contract,storage,clock,raw,grid,channels

def capture_primary(db,channels,end,now):
    # Existing checked 182-point grid and identical checkpoints/quote binding.
    # Public price display has no liquidity precondition: turnover can be unknown.
    before=channels.checkpoints(db)
    pair,_,_,quotes,window=channels.current_snapshot(db,end,now,return_window=True)
    need(channels.checkpoints(db)==before and set(pair)==set(base.COINS)==set(quotes)==set(window),
         "TRI_PUBLIC_PRIMARY_CHANGED")
    for c in base.COINS:
        need(window[c]["tickers"][-1][0]==quotes[c]["observed_us"],
             "TRI_PUBLIC_PRIMARY_QUOTE_BINDING")
    return {"cutoff":end,"pair":{c:[[t,list(v)] for t,v in sorted(pair[c].items())] for c in base.COINS}}

def prepare(home,prior_path):
    contract,storage,clock,raw,grid,channels=verified(home)
    now=datetime.now(timezone.utc);end=clock.closed_minute()
    with closing(contract.open_read(home/"live-data-guard"/storage.NAME)) as db:
        checked=capture_primary(db,channels,end,now)
    prior=prior_read(prior_path,int(now.timestamp()*1000))
    eth=None;reason=None
    try:
        eth=read_eth(home,contract,storage,raw,grid,end,now)
    except Exception as e:
        msg=str(e)
        reason=msg if msg.isascii() and msg.replace("_","").isalnum() and len(msg)<=80 else type(e).__name__
    need(clock.closed_minute()==end,"TRI_PUBLIC_WINDOW_CHANGED")
    doc=snapshot(checked,now,prior,eth)
    return doc,{"status":"TRI_PUBLIC_SQL_PREVIEW","cutoff":end,
                "rows":{c:len(v) for c,v in doc["coins"].items()},
                "eth_current":eth is not None,"eth_reason":reason,
                "public_market_only":True,"no_orders":True,"no_network":True,"no_csv":True}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--preview-output",required=True,type=Path)
    args=p.parse_args();home=Path.home()
    try:
        production=home/"btc-wld-trading/digitalx-public/direct-sql-market.json"
        out=args.preview_output
        # Preview cannot write current publisher path or override any prior file.
        need(out.is_absolute() and out.name=="direct-sql-market.json" and out.parent.resolve()==out.parent and
             out.parent.is_dir() and out.resolve()!=production.resolve() and not os.path.lexists(out),"TRI_PUBLIC_PREVIEW_PATH")
        doc,result=prepare(home,production)
        base.write_public(out,doc)
        print(json.dumps(result,sort_keys=True));return 0
    except Exception as e:
        s=str(e);reason=s if s.isascii() and s.replace("_","").isalnum() and len(s)<=80 else type(e).__name__
        print(json.dumps(dict(status="TRI_PUBLIC_SQL_DEFERRED",reason=reason,no_orders=True,no_network=True)))
        return 2
if __name__=="__main__":raise SystemExit(main())
