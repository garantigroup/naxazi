package ge.garantigroup.naxazi;

import android.app.*;
import android.os.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.MediaStore;
import android.webkit.*;
import android.widget.*;
import android.view.*;
import androidx.core.content.FileProvider;
import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import java.io.*;
import java.util.*;
import android.util.Base64;
import org.json.JSONObject;

public class MainActivity extends ComponentActivity {
    private static final String HOME="https://naxazi.sulikoananidze999.workers.dev/";
    private static final String ORIGIN="https://naxazi.sulikoananidze999.workers.dev";
    private WebView web;
    private ValueCallback<Uri[]> chooser;
    private Uri cameraUri;
    private File cameraFile;
    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private FrameLayout root;
    private PermissionRequest pendingPermission;
    private boolean loginOpen;
    private final Map<String,Transfer> transfers=new HashMap<>();
    private ActivityResultLauncher<Intent> pick;
    private ActivityResultLauncher<String> cameraPermission;
    private static final long MAX=64L*1024*1024;
    private boolean allowed(Uri u){return u!=null&&"https".equals(u.getScheme())&&"naxazi.sulikoananidze999.workers.dev".equals(u.getHost())&&(u.getPort()==-1||u.getPort()==443);}
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        pick=registerForActivityResult(new ActivityResultContracts.StartActivityForResult(),result->{
            Uri[] values=null;
            if(result.getResultCode()==RESULT_OK){
                Intent data=result.getData();
                if(data!=null&&data.getClipData()!=null){
                    int n=data.getClipData().getItemCount();values=new Uri[n];for(int i=0;i<n;i++)values[i]=data.getClipData().getItemAt(i).getUri();
                }else if(data!=null&&data.getData()!=null)values=new Uri[]{data.getData()};
                else if(cameraUri!=null&&cameraFile!=null&&cameraFile.length()>0)values=new Uri[]{cameraUri};
            }
            finishChooser(values);
        });
        cameraPermission=registerForActivityResult(new ActivityResultContracts.RequestPermission(),ok->{
            PermissionRequest r=pendingPermission;pendingPermission=null;
            if(r!=null){if(ok&&allowed(r.getOrigin()))r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});else r.deny();}
        });
        root=new FrameLayout(this);web=new WebView(this);root.addView(web,new FrameLayout.LayoutParams(-1,-1));setContentView(root);
        WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(true);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setJavaScriptCanOpenWindowsAutomatically(false);s.setSupportMultipleWindows(false);s.setMediaPlaybackRequiresUserGesture(true);
        s.setUseWideViewPort(true);s.setLoadWithOverviewMode(true);s.setTextZoom(100);
        CookieManager.getInstance().setAcceptCookie(true);CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return !allowed(r.getUrl());}
            @Override public void onReceivedHttpAuthRequest(WebView v,HttpAuthHandler handler,String host,String realm){
                if(!"naxazi.sulikoananidze999.workers.dev".equals(host)||loginOpen){handler.cancel();return;}
                loginOpen=true;
                LinearLayout box=new LinearLayout(MainActivity.this);box.setOrientation(LinearLayout.VERTICAL);box.setPadding(32,16,32,8);
                EditText user=new EditText(MainActivity.this);user.setSingleLine();user.setText("garanti");user.setHint("მომხმარებელი");box.addView(user);
                EditText pass=new EditText(MainActivity.this);pass.setSingleLine();pass.setHint("პაროლი");pass.setInputType(129);box.addView(pass);
                AlertDialog dialog=new AlertDialog.Builder(MainActivity.this).setTitle("GARANTI Studio — შესვლა").setView(box)
                    .setPositiveButton("შესვლა",(d,w)->{loginOpen=false;handler.proceed(user.getText().toString(),pass.getText().toString());})
                    .setNegativeButton("გაუქმება",(d,w)->{loginOpen=false;handler.cancel();}).create();
                dialog.setOnCancelListener(d->{loginOpen=false;handler.cancel();});dialog.show();pass.requestFocus();
            }
            @Override public void onPageFinished(WebView v,String url){if(allowed(Uri.parse(url)))installDownloadBridge();}
            @Override public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError error){
                if(req.isForMainFrame())new AlertDialog.Builder(MainActivity.this).setTitle("კავშირი ვერ დამყარდა").setMessage("შეამოწმე ინტერნეტი და სცადე ხელახლა.").setPositiveButton("განახლება",(d,w)->web.loadUrl(HOME)).setNegativeButton("დახურვა",null).show();
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams params){
                finishChooser(null);chooser=cb;cameraUri=null;cameraFile=null;
                boolean images=Arrays.stream(params.getAcceptTypes()).anyMatch(t->t.startsWith("image/"));
                Intent gallery=params.createIntent();
                if(images){
                    try{
                        File dir=new File(getCacheDir(),"camera");dir.mkdirs();cameraFile=File.createTempFile("photo-",".jpg",dir);
                        cameraUri=FileProvider.getUriForFile(MainActivity.this,getPackageName()+".files",cameraFile);
                        Intent cam=new Intent(MediaStore.ACTION_IMAGE_CAPTURE);cam.putExtra(MediaStore.EXTRA_OUTPUT,cameraUri);cam.setClipData(ClipData.newRawUri("photo",cameraUri));cam.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                        if(params.isCaptureEnabled()){try{pick.launch(cam);return true;}catch(ActivityNotFoundException ignored){}}
                        Intent choices=Intent.createChooser(gallery,"ფოტოს არჩევა");choices.putExtra(Intent.EXTRA_INITIAL_INTENTS,new Intent[]{cam});pick.launch(choices);return true;
                    }catch(Exception ignored){}
                }
                try{pick.launch(gallery);}catch(Exception e){finishChooser(null);toast("ფაილის არჩევა ვერ მოხერხდა");}return true;
            }
            @Override public void onPermissionRequest(PermissionRequest request){
                runOnUiThread(()->{
                    if(!allowed(request.getOrigin())||!Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)){request.deny();return;}
                    if(checkSelfPermission(android.Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    else {if(pendingPermission!=null)pendingPermission.deny();pendingPermission=request;cameraPermission.launch(android.Manifest.permission.CAMERA);}
                });
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request){if(pendingPermission==request)pendingPermission=null;}
            @Override public void onShowCustomView(View v,CustomViewCallback cb){
                if(fullscreen!=null){cb.onCustomViewHidden();return;}fullscreen=v;fullscreenCallback=cb;web.setVisibility(View.GONE);root.addView(v,new FrameLayout.LayoutParams(-1,-1));getWindow().getDecorView().setSystemUiVisibility(5894);
            }
            @Override public void onHideCustomView(){exitFullscreen();}
        });
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
            WebViewCompat.addWebMessageListener(web,"GarantiFiles",Collections.singleton(ORIGIN),(view,message,source,isMain,reply)->{
                if(isMain&&allowed(source))receive(message,reply);
            });
        }else toast("განაახლე Android System WebView ექსპორტის გამოსაყენებლად");
        web.setDownloadListener((url,ua,disposition,mime,length)->{
            if(url.startsWith("blob:"))web.evaluateJavascript("(async()=>{try{const b=await (await fetch("+JSONObject.quote(url)+")).blob();await window.__garantiExport(b,"+JSONObject.quote(URLUtil.guessFileName(url,disposition,mime))+");}catch(e){alert('ფაილი ვერ შეინახა');}})()",null);
        });
        getOnBackPressedDispatcher().addCallback(this,new androidx.activity.OnBackPressedCallback(true){
            @Override public void handleOnBackPressed(){if(fullscreen!=null){exitFullscreen();return;}new AlertDialog.Builder(MainActivity.this).setTitle("აპლიკაციის დახურვა").setMessage("დარწმუნდი, რომ პროექტი შენახულია.").setPositiveButton("დახურვა",(d,w)->finish()).setNegativeButton("გაგრძელება",null).show();}
        });
        web.loadUrl(HOME);
    }
    private void finishChooser(Uri[] result){if(chooser!=null){chooser.onReceiveValue(result);chooser=null;}}
    private void toast(String text){Toast.makeText(this,text,Toast.LENGTH_LONG).show();}
    private void exitFullscreen(){if(fullscreen==null)return;root.removeView(fullscreen);fullscreen=null;web.setVisibility(View.VISIBLE);getWindow().getDecorView().setSystemUiVisibility(0);if(fullscreenCallback!=null)fullscreenCallback.onCustomViewHidden();fullscreenCallback=null;}
    private void installDownloadBridge(){
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))return;
        web.evaluateJavascript("(function(){if(window.__garantiExport||!window.GarantiFiles)return;const waits=new Map();GarantiFiles.onmessage=e=>{let r=JSON.parse(e.data),w=waits.get(r.key);if(w){waits.delete(r.key);r.ok?w[0]():w[1](Error(r.error||'Export failed'));}};let seq=0;const send=o=>new Promise((res,rej)=>{o.key=String(++seq);waits.set(o.key,[res,rej]);GarantiFiles.postMessage(JSON.stringify(o));});window.__garantiExport=async function(blob,name){const id=crypto.randomUUID();await send({action:'start',id,name,mime:blob.type,size:blob.size});try{for(let i=0;i<blob.size;i+=196608){const a=new Uint8Array(await blob.slice(i,i+196608).arrayBuffer());let str='';for(let j=0;j<a.length;j+=8192)str+=String.fromCharCode(...a.subarray(j,j+8192));await send({action:'chunk',id,data:btoa(str)});}await send({action:'finish',id});}catch(e){try{await send({action:'abort',id});}catch{}throw e;}};if(typeof window.download==='function')window.download=(b,n)=>window.__garantiExport(b,n).catch(e=>alert('ფაილი ვერ შეინახა: '+e.message));})()",null);
    }
    private static class Transfer{
        File file;FileOutputStream out;String name,mime;long size,written;
        Transfer(File f,String n,String m,long s)throws IOException{file=f;name=n;mime=m;size=s;out=new FileOutputStream(f);}
        void abort(){try{out.close();}catch(Exception ignored){}file.delete();}
    }
    private void receive(WebMessageCompat msg,JavaScriptReplyProxy reply){
        String key="";
        try{
            JSONObject o=new JSONObject(msg.getData());key=o.getString("key");String id=o.getString("id"),action=o.getString("action");
            if(!id.matches("[A-Za-z0-9-]{1,80}"))throw new IOException("Invalid transfer");
            if(action.equals("start")){
                long size=o.getLong("size");if(size<0||size>MAX||transfers.size()>=2||transfers.containsKey(id))throw new IOException("File too large or busy");
                String name=o.getString("name").replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]","_");if(name.length()>160)name=name.substring(0,160);if(name.isEmpty())name="GARANTI-export";
                String mime=o.optString("mime","application/octet-stream");if(!Arrays.asList("application/pdf","application/json","image/png","image/jpeg","image/webp","application/octet-stream").contains(mime))mime="application/octet-stream";
                File dir=new File(getCacheDir(),"exports");dir.mkdirs();File sub=new File(dir,id);sub.mkdirs();
                transfers.put(id,new Transfer(new File(sub,name),name,mime,size));
            }else{
                Transfer t=transfers.get(id);if(t==null)throw new IOException("Transfer missing");
                if(action.equals("chunk")){String data=o.getString("data");if(data.length()>270000)throw new IOException("Chunk too large");byte[] b=Base64.decode(data,Base64.DEFAULT);if(t.written+b.length>t.size)throw new IOException("Size mismatch");t.out.write(b);t.written+=b.length;}
                else if(action.equals("abort")){transfers.remove(id);t.abort();}
                else if(action.equals("finish")){if(t.written!=t.size)throw new IOException("Incomplete file");t.out.close();transfers.remove(id);present(t);}
                else throw new IOException("Unknown action");
            }
            reply.postMessage(new JSONObject().put("key",key).put("ok",true).toString());
        }catch(Exception e){try{reply.postMessage(new JSONObject().put("key",key).put("ok",false).put("error",e.getMessage()).toString());}catch(Exception ignored){}}
    }
    private void present(Transfer t){
        new AlertDialog.Builder(this).setTitle(t.name).setItems(new String[]{"შენახვა Downloads-ში","გაზიარება / WhatsApp"},(d,w)->{
            if(w==0)saveFile(t);else {
                Uri uri=FileProvider.getUriForFile(this,getPackageName()+".files",t.file);
                Intent send=new Intent(Intent.ACTION_SEND);send.setType(t.mime);send.putExtra(Intent.EXTRA_STREAM,uri);send.setClipData(ClipData.newRawUri(t.name,uri));send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);startActivity(Intent.createChooser(send,"გაზიარება"));
            }
        }).show();
    }
    private void saveFile(Transfer t){
        if(Build.VERSION.SDK_INT>=29){
            Uri dest=null;try{
                ContentValues v=new ContentValues();v.put(MediaStore.Downloads.DISPLAY_NAME,t.name);v.put(MediaStore.Downloads.MIME_TYPE,t.mime);v.put(MediaStore.Downloads.RELATIVE_PATH,"Download/GARANTI");v.put(MediaStore.Downloads.IS_PENDING,1);
                dest=getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,v);if(dest==null)throw new IOException("No destination");
                try(InputStream in=new FileInputStream(t.file);OutputStream out=getContentResolver().openOutputStream(dest)){if(out==null)throw new IOException("No output");byte[] buf=new byte[65536];int n;while((n=in.read(buf))!=-1)out.write(buf,0,n);}
                v.clear();v.put(MediaStore.Downloads.IS_PENDING,0);getContentResolver().update(dest,v,null,null);toast("შენახულია Downloads/GARANTI");
            }catch(Exception e){if(dest!=null)getContentResolver().delete(dest,null,null);toast("შენახვა ვერ მოხერხდა");}
        }else{Uri uri=FileProvider.getUriForFile(this,getPackageName()+".files",t.file);Intent send=new Intent(Intent.ACTION_SEND);send.setType(t.mime);send.putExtra(Intent.EXTRA_STREAM,uri);send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);startActivity(Intent.createChooser(send,"ფაილის შენახვა / გაზიარება"));}
    }
    @Override protected void onDestroy(){finishChooser(null);for(Transfer t:transfers.values())t.abort();transfers.clear();if(web!=null){web.stopLoading();web.destroy();}super.onDestroy();}
}
