"""Redact a verified settlement journal into public time/direction markers ONLY.
This module never imports the account API, orders or credential modules.
Read-only SQLite, bounded recent records, exact exchange trade timestamps.
"""
import hashlib,json,os,sqlite3,stat
from contextlib import closing
from decimal import Decimal as D
from pathlib import Path

COINS=("BTC","WLD","ETH")
MAX_MARKERS=3000
MAX_ROWS=1501
def need(ok,msg):
    if not ok:raise ValueError(msg)
def canonical(v):return json.dumps(v,sort_keys=True,separators=(",",":"),default=str,allow_nan=False)
def digest(v):return hashlib.sha256(v.encode()).hexdigest()
def amount(v):
    n=D(str(v));need(n.is_finite() and n>=0,"FILL_AMOUNT");return n
def redacted(row,proof,end_ms,start_ms):
    coin=row["coin"];side=row["side"]
    need(coin in COINS and side in ("BUY","SELL") and row["settlementStatus"]=="VERIFIED" and row["status"]=="FILLED" and row["accountSeq"]==1,"FILL_ROW_SCOPE")
    order=proof["order"];pages=proof["trades"]
    need(order["orderType"]=="limit" and order["timeInForce"]=="ioc" and order["clientOrderId"]==row["clientOrderId"] and order["symbol"]==coin.lower()+"_krw" and str(order["side"]).upper()==side and type(order["orderId"]) is int and order["orderId"]>0,"FILL_ORDER_SCOPE")
    need(set(pages) in ({"BTC","WLD"},set(COINS)) and coin in pages and all(isinstance(v,list) and len(v)<1000 for v in pages.values()) and all(not v for c,v in pages.items() if c!=coin),"FILL_TRADE_SCOPE")
    trades=pages[coin];qty=amount(row["filledQty"]);amt=amount(row["filledAmt"])
    need(qty>0 and amt>0 and qty==amount(order["filledQty"]) and amt==amount(order["filledAmt"]),"FILL_TOTAL_SCOPE")
    need(type(proof["start_ms"]) is int and type(proof["end_ms"]) is int and 0<proof["start_ms"]<proof["end_ms"] and proof["matched_trade_rows"]==len(trades) and bool(trades),"FILL_TIME_SCOPE")
    seen=set();q=g=D(0);out=[]
    for t in trades:
        when=t["tradedAt"]
        need(type(t["tradeId"]) is int and t["tradeId"]>0 and t["tradeId"] not in seen and t["orderId"]==order["orderId"] and t["symbol"]==order["symbol"] and str(t["side"]).upper()==side and type(when) is int and proof["start_ms"]<=when<proof["end_ms"],"FILL_TRADE_SCOPE")
        seen.add(t["tradeId"]);tq,ta=amount(t["qty"]),amount(t["amt"]);need(tq>0 and ta>0,"FILL_TRADE_AMOUNT");q+=tq;g+=ta
        if start_ms<when<=end_ms:out.append((coin,when,side))
    need(q==qty and g==amt,"FILL_TRADE_TOTAL")
    return out

def collect(db,start_ms,end_ms):
    need(db.execute("PRAGMA application_id").fetchone()[0]==0x44553035,"FILL_DB_SCOPE")
    db.execute("BEGIN")
    out=set()
    rows=db.execute("SELECT seq,kind,cid,payload,prev,post,hash FROM events WHERE kind='SETTLE' ORDER BY seq DESC LIMIT ?",(MAX_ROWS,)).fetchall()
    for n,kind,cid,raw,prev,post,h in rows:
        need(digest(canonical([n,kind,cid,raw,prev,post]))==h,"FILL_EVENT_HASH")
        event=json.loads(raw);row=event["row"]
        need(row.get("clientOrderId")==cid,"FILL_EVENT_SCOPE")
        qty=amount(row["filledQty"]);proof=event["exchange_proof"]
        need(digest(canonical(proof))==event["proof_digest"],"FILL_PROOF_DIGEST")
        # A single pending order means verified settlement windows are chronological.
        # Stop only on an older proven window, not on guessed order creation time.
        if proof["end_ms"]<=start_ms:break
        if qty==0:continue
        out.update(redacted(row,proof,end_ms,start_ms))
        need(len(out)<=MAX_MARKERS,"FILL_LIMIT")
    else:need(len(rows)<MAX_ROWS,"FILL_WINDOW_LIMIT")
    db.commit()
    return {c:[{"timestamp":t,"side":s} for cc,t,s in sorted(out,key=lambda v:(v[1],v[2],v[0])) if cc==c] for c in COINS}

def read(home,start_ms,end_ms):
    root=home/".btc-wld-dual-v1";p=root/"journal.sqlite3"
    for q,is_dir in ((root,True),(p,False)):
        st=q.lstat();need(q.resolve()==q and st.st_uid==os.getuid() and not st.st_mode&0o077 and (stat.S_ISDIR(st.st_mode) if is_dir else stat.S_ISREG(st.st_mode) and st.st_nlink==1),"FILL_PRIVATE_PATH")
    with closing(sqlite3.connect(p.as_uri()+"?mode=ro",uri=True,timeout=.25)) as db:
        db.execute("PRAGMA query_only=ON")
        return collect(db,start_ms,end_ms)
