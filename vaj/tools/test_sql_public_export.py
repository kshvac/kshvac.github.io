from datetime import datetime, timezone, timedelta
from pathlib import Path
import importlib.util
import json
import tempfile
import unittest
import sys
sys.path.insert(0,str(Path(__file__).parent))
import sql_public_export as x

def fixture(now, gap=False):
    end=(int(now.timestamp()*1000)//x.MINUTE-1)*x.MINUTE
    rows={}
    for c in x.COINS:
        p=70_000_000 if c=="BTC" else 320
        rows[c]=[[t,[p,0 if gap and i==3 else 1,"UNKNOWN_GAP" if gap and i==3 else "ACTUAL",1 if gap and i==3 else 0]]
                 for i,t in enumerate(range(end-181*x.MINUTE,end+x.MINUTE,x.MINUTE))]
    return {"cutoff":end,"pair":rows}

class PublicExportTests(unittest.TestCase):
    def setUp(self): self.now=datetime(2027,1,1,2,0,43,tzinfo=timezone.utc)
    def test_public_fields_and_gap(self):
        p=fixture(self.now,True)
        p["quotes"]={"BTC":{"bid":"secret-not-needed"}}
        p["balance"]={"private":"must not export"}
        doc=x.snapshot(p,self.now)
        self.assertEqual(set(doc),{"schema","source","cutoff","generated_at","coins"})
        self.assertEqual(doc["coins"]["BTC"][3]["close"],None)
        self.assertEqual(doc["coins"]["WLD"][4]["close"],320)
        self.assertNotIn("secret",json.dumps(doc))
        self.assertNotIn("private",json.dumps(doc))
    def test_roll_bounded_24_hours_with_reference(self):
        old=None
        for i in range(0,1600,5):
            now=self.now+timedelta(minutes=i)
            old=x.snapshot(fixture(now),now,old)
        self.assertEqual(len(old["coins"]["BTC"]),1500)
        self.assertEqual(len(old["coins"]["WLD"]),1500)
        self.assertEqual(old["coins"]["BTC"][0]["timestamp"],old["cutoff"]-1499*x.MINUTE)
    def test_gap_between_snapshots_not_invented(self):
        old=x.snapshot(fixture(self.now),self.now)
        now=self.now+timedelta(minutes=200)
        doc=x.snapshot(fixture(now),now,old)
        self.assertEqual(len(doc["coins"]["BTC"]),364)
        self.assertGreater(doc["coins"]["BTC"][182]["timestamp"]-doc["coins"]["BTC"][181]["timestamp"],x.MINUTE)
    def test_refuses_malformed_prior_and_stale(self):
        p=x.snapshot(fixture(self.now),self.now)
        p["coins"]["BTC"][0]["account"]="bad"
        with self.assertRaisesRegex(ValueError,"PUBLIC_SQL_ROW_FIELDS"):
            x.snapshot(fixture(self.now),self.now,p)
        with self.assertRaisesRegex(ValueError,"PUBLIC_SQL_NOT_CURRENT"):
            x.snapshot(fixture(self.now),self.now+timedelta(minutes=1))
    def test_atomic_output_and_no_symlink(self):
        doc=x.snapshot(fixture(self.now),self.now)
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/"direct-sql-market.json"
            x.write_public(p,doc)
            self.assertEqual(x.read_existing(p,int(self.now.timestamp()*1000)),doc)
            target=Path(td)/"target"
            p.rename(target)
            p.symlink_to(target)
            with self.assertRaises(OSError):
                x.read_existing(p,int(self.now.timestamp()*1000))
    def test_pair_drift_refused(self):
        p=fixture(self.now);p["pair"]["WLD"].pop()
        with self.assertRaisesRegex(ValueError,"PUBLIC_SQL_CURRENT_WINDOW"):
            x.snapshot(p,self.now)

if __name__ == "__main__":
    unittest.main()
