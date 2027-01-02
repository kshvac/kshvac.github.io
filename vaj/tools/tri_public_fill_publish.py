"""Owner-approved public fill time/direction-only publication.
Uses existing market publishing job, read-only journal, same S3 object.
No private fields in public JSON, order or transfer operations.
"""
import argparse, contextlib, fcntl, hashlib, json, os, re, shlex, stat, subprocess, tempfile, time
from pathlib import Path
import sql_public_export as base
import sql_public_export_tri as tri
import sql_public_fill_markers as markers
from datetime import datetime

TAG="BTC_WLD_DIRECT_SQL_PUBLIC"
OLD_PIN="0af3593c84309e180f9c44d6c7336ba0aa978578"
OLD_BLOBS={"tri_public_publish.py":"d326d2ffc250feb77e2e6d3e65d592873114222f",
           "sql_public_export_tri.py":"a7b704f5a923470ed74adbd3f78b996d16c5932c","sql_public_export.py":"8fa93b2b428dbb625a0ff95b4ccc2b3082e89668"}
NAMES=("tri_public_fill_publish.py","sql_public_export_tri.py","sql_public_export.py","sql_public_fill_markers.py")
BUCKET="kshvac-digitalx-vaj-data"; KEY="direct-sql-market.json"
CDN="https://d251mfkhswowwo.cloudfront.net/direct-sql-market.json"
LOCK="/tmp/btc_wld_direct_public.lock"
APPROVAL="APPROVE_PUBLIC_FILL_TIMES"
def need(ok,reason):
    if not ok:raise ValueError(reason)
def sha(b):return hashlib.sha256(b).hexdigest()
def blob(b):return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
def old_root(home):return home/"live-data-guard/direct-sql-public-tri-v1"
def root(home):return home/"live-data-guard/direct-sql-public-fills-v1"
def output(home):return home/"btc-wld-trading/digitalx-public"/KEY
def check_file(p,private=False):
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,"rb") as f:
        s=os.fstat(f.fileno());need(stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1
           and s.st_size<=1024*1024 and (not private or not s.st_mode&0o077),"TRI_PUBLISH_FILE_SCOPE")
        b=f.read(1024*1024+1);s2=os.fstat(f.fileno())
        need(len(b)==s.st_size==s2.st_size and s.st_mtime_ns==s2.st_mtime_ns,"TRI_PUBLISH_FILE_CHANGED")
        return b
def private_dir(p):
    s=p.lstat();need(stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and not s.st_mode&0o077 and p.resolve()==p,
                     "TRI_PUBLISH_PRIVATE_ROOT")
def write_new(p,b):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,"wb") as f:f.write(b);f.flush();os.fsync(f.fileno())
def write_atomic(p,b):
    fd,tmp=tempfile.mkstemp(prefix=".tri-public-",dir=p.parent)
    try:
        with os.fdopen(fd,"wb") as f:f.write(b);f.flush();os.fsync(f.fileno())
        os.replace(tmp,p)
        d=os.open(p.parent,os.O_RDONLY)
        try:os.fsync(d)
        finally:os.close(d)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def canonical(doc):
    b=json.dumps(doc,sort_keys=True,separators=(",",":"),allow_nan=False).encode()+b"\n"
    need(len(b)<=base.MAX_BYTES,"TRI_PUBLISH_SIZE")
    return b
def active(s):return [l for l in s.splitlines() if l.strip() and not l.lstrip().startswith("#")]
def tags(s):return [l.split()[-1] for l in active(s)]
def cron_get():return subprocess.check_output(["crontab","-l"],text=True,timeout=5)
def cron_write(s):subprocess.run(["crontab","-"],input=s,text=True,check=True,timeout=5)
def line(home,old=False):
    r=old_root(home) if old else root(home)
    py=home/"btc-wld-trading/venv/bin/python"
    next_=home/"i2-observation/rc3-sql-stage-cc10a";data=home/"live-data-guard/dual-sql-data-v1"
    script="tri_public_publish.py" if old else "tri_public_fill_publish.py"
    cmd=" ".join(shlex.quote(str(p)) for p in ("/usr/bin/env","PYTHONPATH="+str(next_)+":"+str(data)+":"+str(r),py,"-P","-B",r/script,"--tick"))
    return "1-59/2 * * * * /bin/sleep 16; /usr/bin/flock -n "+LOCK+" /usr/bin/timeout -k 1 15 /usr/bin/nice -n 19 "+cmd+" >> "+shlex.quote(str(r/"publish.log"))+" 2>&1 # "+TAG
def plan(old,home):
    ts=tags(old)
    need(ts.count(TAG)==1 and line(home,True) in active(old) and line(home) not in active(old)
         and ts.count("BTC_WLD_SQL_DATA_1M")==1
         and not set(ts)&{"DIGITALX_S3_PUBLISH","BTC_WLD_DIGITALX_PAGES_FILLS"},"TRI_PUBLISH_CRON_SCOPE")
    oldline=line(home,True)
    return "".join((line(home)+("\n" if l.endswith("\n") else "")) if l.rstrip("\n")==oldline else l
                   for l in old.splitlines(keepends=True))
def verify_old(home):
    r=old_root(home);private_dir(r)
    raw=check_file(r/"enabled.json",True);m=json.loads(raw)
    need(set(m)=={"schema","pin","files","previous_marker_sha"} and m["schema"]=="TRI_PUBLIC_SQL"
         and m["pin"]==OLD_PIN and set(m["files"])==set(OLD_BLOBS),"TRI_PUBLISH_OLD_MANIFEST")
    for n,h in OLD_BLOBS.items():
        b=check_file(r/n,True)
        need(blob(b)==h and sha(b)==m["files"][n],"TRI_PUBLISH_OLD_SOURCE_DRIFT")
    return sha(raw)
def source_files():
    p=Path(__file__).resolve().parent
    need(Path(base.__file__).resolve()==p/"sql_public_export.py" and
         Path(tri.__file__).resolve()==p/"sql_public_export_tri.py" and Path(markers.__file__).resolve()==p/"sql_public_fill_markers.py","TRI_PUBLISH_BINDING")
    files={n:check_file(p/n) for n in NAMES}
    need(blob(files["sql_public_export.py"])==OLD_BLOBS["sql_public_export.py"],"TRI_PUBLISH_BASE_DRIFT")
    return files
def verify_active(home):
    r=root(home);private_dir(r)
    m=json.loads(check_file(r/"enabled.json",True))
    need(set(m)=={"schema","pin","files","previous_marker_sha"} and m["schema"]=="TRI_PUBLIC_SQL_FILLS"
         and re.fullmatch("[0-9a-f]{40}",m["pin"]) and set(m["files"])==set(NAMES),
         "TRI_PUBLISH_MANIFEST")
    need(Path(__file__).resolve()==r/"tri_public_fill_publish.py","TRI_PUBLISH_LOCATION")
    need(m["previous_marker_sha"]==verify_old(home),"TRI_PUBLISH_OLD_MARKER_CHANGED")
    for n,b in source_files().items():need(sha(b)==m["files"][n],"TRI_PUBLISH_SOURCE_DRIFT")
    cr=cron_get();need(tags(cr).count(TAG)==1 and line(home) in active(cr)
                     and line(home,True) not in active(cr),"TRI_PUBLISH_ACTIVE_CRON")
def upload_cmd(p):
    return ["/usr/local/bin/aws","s3api","put-object","--bucket",BUCKET,"--key",KEY,"--body",str(p),
            "--content-type","application/json","--cache-control","no-cache, max-age=0","--profile","digitalx-publish",
            "--region","ap-northeast-2","--cli-connect-timeout","3","--cli-read-timeout","5","--no-cli-pager"]
def cdn():
    import requests
    r=requests.get(CDN,params={"t":str(time.time_ns())},timeout=5,allow_redirects=False)
    need(r.status_code==200 and len(r.content)<=base.MAX_BYTES,"TRI_PUBLISH_CDN_RESPONSE")
    return r.content
def upload(path):
    env=dict(os.environ,AWS_MAX_ATTEMPTS="1")
    p=subprocess.run(upload_cmd(path),env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10,check=False)
    need(p.returncode==0,"TRI_PUBLISH_S3_FAILED")
def prepared(home):
    path=output(home);doc,res=tri.prepare(home,path)
    start=doc["cutoff"]-base.MAX_MINUTES*base.MINUTE;end=int(datetime.fromisoformat(doc["generated_at"]).timestamp()*1000)
    try:
        doc["fills"]=markers.read(home,start,end)
        canonical(tri.validate(doc,int(time.time()*1000)))
        res.update(fill_status="READY",fill_markers={c:len(v) for c,v in doc["fills"].items()})
    except Exception:
        doc.pop("fills",None);res.update(fill_status="UNAVAILABLE")
    res.pop("public_market_only",None);res.pop("no_network",None);res["public_scope"]="MARKET_AND_VERIFIED_FILL_TIME_DIRECTION_ONLY"
    b=canonical(tri.validate(doc,int(time.time()*1000)))
    return doc,res,b
@contextlib.contextmanager
def own_lock():
    fd=os.open(LOCK,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,"rb+") as f:
        s=os.fstat(f.fileno())
        need(stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1,"TRI_PUBLISH_LOCK_SCOPE")
        fcntl.flock(f.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield
def apply(home,pin,approval):
    need(approval==APPROVAL and re.fullmatch("[0-9a-f]{40}",pin or ""),"TRI_PUBLISH_APPROVAL")
    with own_lock():
        old=cron_get();new=plan(old,home);previous=verify_old(home)
        files=source_files();r=root(home);path=output(home)
        need(not os.path.lexists(r) and path.parent.resolve()==path.parent,"TRI_PUBLISH_ALREADY_OR_PATH")
        oldbytes=check_file(path)
        tri.validate(json.loads(oldbytes),int(time.time()*1000))
        need(cdn()==oldbytes,"TRI_PUBLISH_PREVIOUS_CDN_MISMATCH")
        doc,res,b=prepared(home)
        need(res["fill_status"]=="READY" and res["eth_current"] and "ETH" in doc["coins"] and
             doc["coins"]["ETH"][-1]["timestamp"]==doc["cutoff"],"TRI_PUBLISH_ETH_NOT_READY")
        need(cron_get()==old and check_file(path)==oldbytes,"TRI_PUBLISH_BEFORE_CHANGED")
        m={"schema":"TRI_PUBLIC_SQL_FILLS","pin":pin,"files":{n:sha(v) for n,v in files.items()},"previous_marker_sha":previous}
        os.mkdir(r,0o700)
        tried=False;local=False;success=False
        try:
            for n,v in files.items():write_new(r/n,v)
            write_new(r/"cron.before",old.encode())
            with tempfile.TemporaryDirectory(prefix="tri-public-preview-") as td:
                staged=Path(td)/KEY;write_new(staged,b);tried=True;upload(staged)
                need(cdn()==b,"TRI_PUBLISH_CDN_NOT_MATCHED")
            need(cron_get()==old and check_file(path)==oldbytes,"TRI_PUBLISH_BEFORE_CHANGED")
            write_atomic(path,b);local=True
            write_new(r/"enabled.json",(json.dumps(m,sort_keys=True)+"\n").encode())
            cron_write(new);need(cron_get()==new,"TRI_PUBLISH_CRON_WRITE")
            success=True
        finally:
            if not success:
                # Restore only state this attempt still owns. If external state
                # changed, leave the unarmed files and fail explicitly.
                restored=False
                try:
                    current=cron_get()
                    if current==new:cron_write(old);current=cron_get()
                    need(current==old,"TRI_PUBLISH_ROLLBACK_CRON")
                    if local:
                        need(check_file(path)==b,"TRI_PUBLISH_ROLLBACK_LOCAL")
                        write_atomic(path,oldbytes)
                    else:need(check_file(path)==oldbytes,"TRI_PUBLISH_ROLLBACK_LOCAL")
                    if tried:
                        visible=cdn()
                        if visible==b:
                            with tempfile.TemporaryDirectory(prefix="tri-public-rollback-") as td:
                                p=Path(td)/KEY;write_new(p,oldbytes);upload(p)
                                need(cdn()==oldbytes,"TRI_PUBLISH_ROLLBACK_CDN")
                        else:need(visible==oldbytes,"TRI_PUBLISH_ROLLBACK_CDN")
                    restored=True
                finally:
                    if restored:
                        for n in (*NAMES,"cron.before","enabled.json"):
                            p=r/n
                            if p.exists():p.unlink()
                        r.rmdir()
        return dict(res,status="TRI_PUBLIC_FILL_AUTOPUBLISH_ACTIVE",cdn_verified=True,interval_minutes=2,
                    existing_cron_replaced=1,no_new_cron=True,no_orders=True,no_transfer=True)
def tick(home):
    verify_active(home)
    doc,res,b=prepared(home);path=output(home)
    need(path.parent.resolve()==path.parent,"TRI_PUBLISH_OUTPUT_PATH")
    check_file(path)
    write_atomic(path,b);upload(path)
    return dict(res,status="TRI_PUBLIC_FILL_PUBLISHED",interval_minutes=2,no_orders=True,no_transfer=True)
def main():
    p=argparse.ArgumentParser(description=__doc__);g=p.add_mutually_exclusive_group(required=True)
    g.add_argument("--apply",action="store_true");g.add_argument("--tick",action="store_true");g.add_argument("--check",action="store_true")
    p.add_argument("--commit");p.add_argument("--approve");args=p.parse_args()
    try:
        home=Path.home()
        if args.check:
            verify_old(home);plan(cron_get(),home);_,r,_=prepared(home);need(r["fill_status"]=="READY","PUBLIC_FILL_PREVIEW_UNAVAILABLE");r.update(status="PUBLIC_FILL_READONLY_PREVIEW",no_upload=True)
        else:r=apply(home,args.commit,args.approve) if args.apply else tick(home)
        rc=0
    except Exception as e:
        s=str(e);reason=s if s.isascii() and s.replace("_","").isalnum() and len(s)<=80 else type(e).__name__
        r=dict(status="TRI_PUBLIC_DEFERRED_OR_BLOCKED",reason=reason,no_orders=True,no_transfer=True);rc=2
    print(json.dumps(r,sort_keys=True),flush=True);return rc
if __name__=="__main__":raise SystemExit(main())
