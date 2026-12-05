import base64
import io
import json
import tempfile
import unittest
from pathlib import Path
from server.app import create_app

class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.password="strong-test-password"
        self.app=create_app(data_dir=self.temp.name,password=self.password,public_origin="https://test.example")
        self.record={"id":"test-1","name":"აზომვა","fields":["სატესტო"],"pages":[[{"type":"photo","source":"data:image/png;base64,AAAA"}]],"pageIndex":0}

    def call(self, method, path, value=None, rev=None, auth=True, origin="https://test.example", marker=True, app=None):
        payload=b"" if value is None else json.dumps(value).encode()
        env={"REQUEST_METHOD":method,"PATH_INFO":path,"HTTP_HOST":"test.example","wsgi.input":io.BytesIO(payload),"CONTENT_LENGTH":str(len(payload)),"CONTENT_TYPE":"application/json","HTTP_ORIGIN":origin}
        if marker: env["HTTP_X_NAXAZI_REQUEST"]="1"
        if auth: env["HTTP_AUTHORIZATION"]="Basic "+base64.b64encode(("garanti:"+self.password).encode()).decode()
        if rev is not None: env["HTTP_IF_MATCH"]=str(rev)
        result=[]
        raw=b"".join((app or self.app)(env,lambda status,headers:result.append((status,dict(headers)))))
        status=int(result[0][0].split()[0])
        return status,json.loads(raw) if result[0][1].get("Content-Type","").startswith("application/json") else raw,result[0][1]

    def test_auth_and_csrf(self):
        self.assertEqual(self.call("GET","/healthz",auth=False)[0],200)
        self.assertEqual(self.call("GET","/api/projects",auth=False)[0],401)
        self.assertEqual(self.call("POST","/api/projects",self.record,origin="https://evil.example")[0],403)
        self.assertEqual(self.call("POST","/api/projects",self.record,marker=False)[0],403)
        self.assertEqual(self.call("GET","/api/projects")[1],[])

    def test_crud_revision_and_restart(self):
        self.assertEqual(self.call("POST","/api/projects",self.record)[0:2],(201,{"id":"test-1","revision":1}))
        self.assertEqual(self.call("POST","/api/projects",self.record)[0],409)
        self.assertNotIn("pages",self.call("GET","/api/projects")[1][0])
        detail=self.call("GET","/api/projects/test-1")[1]
        self.assertEqual(detail["pages"],self.record["pages"])
        self.assertEqual(detail["fields"],self.record["fields"])
        self.record["name"]="განახლებული"
        self.assertEqual(self.call("PUT","/api/projects/test-1",self.record,rev=1)[1]["revision"],2)
        self.assertEqual(self.call("PUT","/api/projects/test-1",self.record,rev=1)[0],409)
        self.assertEqual(self.call("DELETE","/api/projects/test-1",rev=1)[0],409)
        reopened=create_app(data_dir=self.temp.name,password=self.password,public_origin="https://test.example")
        self.assertEqual(self.call("GET","/api/projects/test-1",app=reopened)[1]["name"],"განახლებული")
        self.assertEqual(self.call("DELETE","/api/projects/test-1",rev=2)[0],200)
        self.assertEqual(self.call("GET","/api/projects/test-1")[0],404)
        self.assertEqual(self.call("PUT","/api/projects/test-1",self.record,rev=2)[0],409)

    def test_validation_and_ui(self):
        self.assertEqual(self.call("POST","/api/projects",{**self.record,"id":"../bad"})[0],400)
        self.assertEqual(self.call("POST","/api/projects",{**self.record,"pages":[]})[0],400)
        self.assertEqual(self.call("GET","/")[0],200)
        status,html,headers=self.call("GET","/")
        self.assertIn(b'<script src="/server-client.js"></script>',html)
        self.assertEqual(headers["Cache-Control"],"no-store")
        self.assertEqual(self.call("GET","/server-client.js")[0],200)

if __name__=="__main__":
    unittest.main()
