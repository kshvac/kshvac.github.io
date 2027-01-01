from datetime import datetime,timezone,timedelta
import json,sqlite3
from types import SimpleNamespace
import unittest
import sql_public_export as base
import sql_public_export_tri as x
from test_sql_public_export import fixture
class TriPublic(unittest.TestCase):
    def setUp(self):self.now=datetime(2027,1,1,2,0,43,tzinfo=timezone.utc)
    def pts(self,now,len_=40):
        end=fixture(now)["cutoff"]
        return {t:(3200000,1,"ACTUAL",0) for t in range(end-(len_-1)*base.MINUTE,end+base.MINUTE,base.MINUTE)}
    def test_two_coin_compatibility(self):
        a=base.snapshot(fixture(self.now),self.now)
        b=x.snapshot(fixture(self.now),self.now,a,None)
        self.assertEqual(set(a["coins"]),set(b["coins"]))
        self.assertEqual(a,b)
    def test_eth_partial_no_private(self):
        p=fixture(self.now);p["secret"]={"balance":"must not publish"}
        pts=self.pts(self.now);pts[max(pts)]=(1,0,"UNKNOWN_GAP",1)
        d=x.snapshot(p,self.now,None,pts)
        self.assertEqual(set(d["coins"]),set(x.COINS))
        self.assertEqual(len(d["coins"]["ETH"]),40)
        self.assertIsNone(d["coins"]["ETH"][-1]["close"])
        self.assertNotIn("secret",json.dumps(d))
        self.assertFalse(any(set(r)!={"timestamp","close","quality"} for v in d["coins"].values() for r in v))
    def test_prior_eth_stale_not_fabricated(self):
        d=x.snapshot(fixture(self.now),self.now,None,self.pts(self.now))
        later=self.now+timedelta(minutes=8)
        a=x.snapshot(fixture(later),later,d,None)
        self.assertEqual(a["coins"]["ETH"][-1]["timestamp"],d["cutoff"])
        self.assertEqual(a["cutoff"],d["cutoff"]+8*base.MINUTE)
        b=x.snapshot(fixture(later),later,a,self.pts(later))
        self.assertEqual(b["coins"]["ETH"][-1]["timestamp"],b["cutoff"])
    def test_public_primary_does_not_require_turnover(self):
        end=fixture(self.now)["cutoff"]
        pair={c:{t:tuple(v) for t,v in rows} for c,rows in fixture(self.now)["pair"].items()}
        cp={c:(1,"a",2,"b") for c in base.COINS}
        ch=SimpleNamespace(checkpoints=lambda db:cp,
            current_snapshot=lambda db,end,now,return_window:(pair,{},{"BTC":{"turnover_5m":None},"WLD":{"turnover_5m":None}},
                 {c:{"observed_us":2} for c in base.COINS},{c:{"tickers":[(2,)]} for c in base.COINS}))
        result=x.capture_primary(None,ch,end,self.now)
        out=x.snapshot(result,self.now,None)
        self.assertEqual(len(out["coins"]["BTC"]),182)
        ch.checkpoints=lambda db:{"BTC":(1,),"WLD":(1,)}
        ch.current_snapshot=lambda *a,**k:(pair,{}, {}, {c:{"observed_us":3} for c in base.COINS},{c:{"tickers":[(2,)]} for c in base.COINS})
        with self.assertRaisesRegex(ValueError,"TRI_PUBLIC_PRIMARY_QUOTE_BINDING"):x.capture_primary(None,ch,end,self.now)
    def test_bad_eth_rejected(self):
        d=x.snapshot(fixture(self.now),self.now,None,self.pts(self.now))
        d["coins"]["ETH"][0]["orderId"]="private"
        with self.assertRaisesRegex(ValueError,"TRI_PUBLIC_ETH_FIELDS"):x.validate(d,int(self.now.timestamp()*1000))
    def test_eth_bounded_window(self):
        raw=SimpleNamespace(MAX_TICKERS=24000,MAX_PREDECESSOR_MINUTES=1440,FIELDS=("open","high","low","close","volume"))
        now_us=int(self.now.timestamp()*1e6);end=fixture(self.now)["cutoff"]
        start=end-40*base.MINUTE;first=start+base.MINUTE
        db=sqlite3.connect(":memory:")
        db.executescript("CREATE TABLE capture_checkpoint(coin,candle_us,candle_sha,ticker_us,ticker_sha); CREATE TABLE raw_ticker(coin,observed_us,traded_ms,price,bid,ask); CREATE TABLE raw_candle_current(coin,ts,payload,observed_us);")
        db.execute("INSERT INTO capture_checkpoint VALUES('ETH',?,'a',?,'b')",(now_us,now_us))
        candle=json.dumps(["100","100","100","100","1"])
        db.executemany("INSERT INTO raw_candle_current VALUES('ETH',?,?,?)",[(t,candle,now_us) for t in range(start,end+base.MINUTE,base.MINUTE)])
        db.executemany("INSERT INTO raw_ticker VALUES('ETH',?,?,100,99,101)",[(t*1000+1000,t) for t in range(start,end+base.MINUTE,base.MINUTE)]+[(now_us,end)])
        db.commit()
        actual,w=x.eth_window(db,end,now_us,raw)
        self.assertEqual(actual,first)
        self.assertEqual(w["tickers"][-1][0],now_us)
        self.assertEqual(w["candles"][0][0],first)
        db.close()
if __name__=="__main__":unittest.main()
