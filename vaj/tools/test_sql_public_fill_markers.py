import json,sqlite3,unittest
from datetime import datetime,timezone
from unittest.mock import patch
import sql_public_fill_markers as f
import sql_public_export_tri as tri
import tri_public_fill_publish as pub
from test_sql_public_export import fixture

class Markers(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(":memory:");self.addCleanup(self.db.close)
        self.db.executescript("PRAGMA application_id=0x44553035; CREATE TABLE events(seq,kind,cid,payload,prev,post,hash);")
        self.now=1798848000000;self.start=self.now-60000
    def add(self,seq,coin,side,when,qty="1",bad=None):
        cid="PRIVATE-CID-"+str(seq);total=str(int(qty)*100)
        row=dict(clientOrderId=cid,accountSeq=1,coin=coin,side=side,settlementStatus="VERIFIED",status="FILLED" if qty!="0" else "ZERO_FILL",filledQty=qty,filledAmt=total,strategy="PRIVATE_STRATEGY")
        order=dict(orderId=seq,clientOrderId=cid,symbol=coin.lower()+"_krw",side=side.lower(),orderType="limit",timeInForce="ioc",filledQty=qty,filledAmt=total)
        pages={c:[] for c in f.COINS}
        if qty!="0":pages[coin]=[dict(symbol=order["symbol"],side=side.lower(),orderId=seq,tradeId=seq,tradedAt=when,qty=qty,amt=total,price="100")]
        proof=dict(order=order,trades=pages,start_ms=when-500,end_ms=when+2000,matched_trade_rows=len(pages[coin]),before={"PRIVATE":"PRIVATE"},after={"PRIVATE":"PRIVATE"})
        if bad:bad(row,proof)
        event=dict(row=row,exchange_proof=proof,proof_digest=f.digest(f.canonical(proof)))
        fields=[seq,"SETTLE",cid,f.canonical(event),"prev","post"]
        self.db.execute("INSERT INTO events VALUES(?,?,?,?,?,?,?)",(*fields,f.digest(f.canonical(fields))))
        self.db.commit()
    def test_only_actual_time_and_direction(self):
        self.add(1,"BTC","BUY",self.start+100)
        self.add(2,"BTC","SELL",self.start+5000,qty="0")
        self.add(3,"ETH","SELL",self.now-100)
        doc=f.collect(self.db,self.start,self.now)
        self.assertEqual(doc,{"BTC":[{"timestamp":self.start+100,"side":"BUY"}],"WLD":[],"ETH":[{"timestamp":self.now-100,"side":"SELL"}]})
        self.assertNotIn("PRIVATE",json.dumps(doc));self.assertNotIn("price",json.dumps(doc))
    def test_future_and_old_not_published(self):
        self.add(1,"BTC","BUY",self.start-10000)
        self.add(2,"WLD","BUY",self.now+10)
        self.assertEqual(f.collect(self.db,self.start,self.now),dict.fromkeys(f.COINS,[]))
    def test_non_limit_and_mismatched_trade_rejected(self):
        self.add(1,"BTC","BUY",self.now-500,bad=lambda r,p:p["order"].update(orderType="market"))
        with self.assertRaisesRegex(ValueError,"FILL_ORDER_SCOPE"):f.collect(self.db,self.start,self.now)
    def test_tampered_row_rejected(self):
        self.add(1,"WLD","BUY",self.now-100)
        self.db.execute("UPDATE events SET hash='bad'");self.db.commit()
        with self.assertRaisesRegex(ValueError,"FILL_EVENT_HASH"):f.collect(self.db,self.start,self.now)
    def test_payload_no_private_or_future_field(self):
        now=datetime(2027,1,2,0,0,43,tzinfo=timezone.utc);ms=int(now.timestamp()*1000)
        d=tri.snapshot(fixture(now),now,None);d["fills"]={"BTC":[{"timestamp":ms-100,"side":"BUY"}],"ETH":[],"WLD":[]}
        tri.validate(d,ms)
        # Prior extended feed is accepted, but rebuilt market has no old marker data.
        self.assertNotIn("fills",tri.snapshot(fixture(now),now,d))
        d["fills"]["BTC"][0]["qty"]=1
        with self.assertRaisesRegex(ValueError,"PUBLIC_FILL_ROW"):tri.validate(d,ms)
    def test_missing_markers_does_not_block_market(self):
        now=datetime.now(timezone.utc);d=tri.snapshot(fixture(now),now,None)
        with patch.object(tri,"prepare",return_value=(d,{"eth_current":True})),patch.object(f,"read",side_effect=ValueError("PRIVATE_ERROR")):
            out,res,b=pub.prepared(None if False else __import__("pathlib").Path("/tmp"))
        self.assertNotIn("fills",out);self.assertNotIn(b"PRIVATE_ERROR",b);self.assertEqual(res["fill_status"],"UNAVAILABLE")

if __name__=="__main__":unittest.main()
