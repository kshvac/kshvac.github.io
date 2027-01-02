import unittest
from pathlib import Path
from unittest.mock import patch
import tempfile
import tri_public_fill_publish as p

class Publisher(unittest.TestCase):
    def setUp(self):
        self.home=Path("/home/ubuntu")
        self.old="MAILTO=''\n# saved history\n* * * * * /bin/true # BTC_WLD_SQL_DATA_1M\n"+p.line(self.home,True)+"\n* * * * * /bin/true # BTC_WLD_DUAL_LIVE\n"
    def test_one_exact_line_same_schedule_and_lock(self):
        new=p.plan(self.old,self.home)
        self.assertEqual(len(self.old.splitlines()),len(new.splitlines()))
        self.assertEqual(new.replace(p.line(self.home),p.line(self.home,True)),self.old)
        self.assertEqual(p.tags(self.old),p.tags(new))
        self.assertEqual(p.line(self.home).split()[:14],p.line(self.home,True).split()[:14])
    def test_no_duplicate_or_legacy(self):
        for bad in (self.old+p.line(self.home,True)+"\n",
                    self.old.replace("1-59/2","1-59/3"),
                    self.old+"* * * * * true # DIGITALX_S3_PUBLISH\n"):
            with self.assertRaisesRegex(ValueError,"TRI_PUBLISH_CRON_SCOPE"):p.plan(bad,self.home)
    def test_approval_before_lock_or_external_calls(self):
        with patch.object(p,"own_lock") as lock,patch.object(p,"upload") as upload:
            with self.assertRaisesRegex(ValueError,"TRI_PUBLISH_APPROVAL"):p.apply(self.home,"a"*40,"bad")
            lock.assert_not_called();upload.assert_not_called()
    def test_upload_fixed_public_scope(self):
        cmd=p.upload_cmd(Path("/tmp/direct-sql-market.json"))
        self.assertEqual(cmd[:3],["/usr/local/bin/aws","s3api","put-object"])
        self.assertEqual(cmd[cmd.index("--bucket")+1],"kshvac-digitalx-vaj-data")
        self.assertEqual(cmd[cmd.index("--key")+1],"direct-sql-market.json")
        self.assertEqual(cmd[cmd.index("--profile")+1],"digitalx-publish")
        self.assertNotIn("--acl",cmd)
    def test_nonexistent_eth_no_upload_no_cron_modification(self):
        with tempfile.TemporaryDirectory() as td:
            home=Path(td);out=p.output(home);out.parent.mkdir(parents=True)
            oldb=b"{}";out.write_bytes(oldb)
            old=self.old.replace(str(self.home),str(home))
            with patch.object(p,"own_lock",p.contextlib.nullcontext),patch.object(p,"cron_get",return_value=old),patch.object(p,"verify_old",return_value="a"*64),patch.object(p,"source_files",return_value={}),patch.object(p.tri,"validate"),patch.object(p,"cdn",return_value=oldb),patch.object(p,"prepared",return_value=({"coins":{}},{"eth_current":False,"fill_status":"READY"},b"{}")),patch.object(p,"upload") as upload,patch.object(p,"cron_write") as write:
                with self.assertRaisesRegex(ValueError,"TRI_PUBLISH_ETH_NOT_READY"):p.apply(home,"a"*40,p.APPROVAL)
                upload.assert_not_called();write.assert_not_called()
                self.assertFalse(p.root(home).exists())
    def fake_apply(self,fail=False):
        with tempfile.TemporaryDirectory() as td:
            home=Path(td);out=p.output(home);out.parent.mkdir(parents=True);p.root(home).parent.mkdir()
            oldb=b"old public";newb=b"new public";out.write_bytes(oldb)
            old=self.old.replace(str(self.home),str(home));new=p.plan(old,home)
            cr=[old];visible=[oldb];sent=[]
            def upload(path):visible[0]=path.read_bytes();sent.append(visible[0])
            def write(s):
                if fail and s==new:raise RuntimeError("synthetic cron error")
                cr[0]=s
            doc={"cutoff":100,"coins":{"ETH":[{"timestamp":100}]}}
            result={"eth_current":True,"fill_status":"READY"}
            with patch.object(p,"own_lock",p.contextlib.nullcontext),patch.object(p,"cron_get",side_effect=lambda:cr[0]),patch.object(p,"verify_old",return_value="a"*64),patch.object(p,"source_files",return_value={n:b"fixture" for n in p.NAMES}),patch.object(p.tri,"validate"),patch.object(p.json,"loads",return_value={}),patch.object(p,"cdn",side_effect=lambda:visible[0]),patch.object(p,"prepared",return_value=(doc,result,newb)),patch.object(p,"upload",side_effect=upload),patch.object(p,"cron_write",side_effect=write):
                if fail:
                    with self.assertRaisesRegex(RuntimeError,"synthetic cron error"):p.apply(home,"a"*40,p.APPROVAL)
                    self.assertEqual(cr[0],old);self.assertEqual(out.read_bytes(),oldb)
                    self.assertEqual(sent,[newb,oldb]);self.assertFalse(p.root(home).exists())
                else:
                    self.assertEqual(p.apply(home,"a"*40,p.APPROVAL)["status"],"TRI_PUBLIC_FILL_AUTOPUBLISH_ACTIVE")
                    self.assertEqual(cr[0],new);self.assertEqual(out.read_bytes(),newb)
                    self.assertEqual(sent,[newb]);self.assertTrue((p.root(home)/"enabled.json").is_file())
    def test_success_preserves_one_cron(self):self.fake_apply()
    def test_apply_failure_restores_exact_owned_state(self):self.fake_apply(True)
if __name__=="__main__":unittest.main()
