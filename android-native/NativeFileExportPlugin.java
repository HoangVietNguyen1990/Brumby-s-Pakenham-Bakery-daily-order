package au.com.brumbys.pakenham.orders;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

@CapacitorPlugin(name = "NativeFileExport")
public class NativeFileExportPlugin extends Plugin {
    private static final String TAG = "NativeFileExport";

    @PluginMethod
    public void saveAndShareFile(PluginCall call) {
        String fileName = call.getString("fileName", "orders_database.xlsx");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String base64Data = call.getString("base64", "");
        String shareTitle = call.getString("title", fileName);
        boolean openShare = Boolean.TRUE.equals(call.getBoolean("share", true));

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("Empty file data.");
            return;
        }

        final byte[] bytes;
        try {
            bytes = Base64.decode(base64Data, Base64.DEFAULT);
        } catch (Exception e) {
            call.reject("Invalid base64 data: " + e.getMessage());
            return;
        }

        Context ctx = getContext();
        Uri savedUri = null;
        String savedLocation = "Downloads/" + fileName;

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                // Android 10+ (API 29+): write directly into public Downloads/ via MediaStore (zero permission needed)
                ContentResolver resolver = ctx.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                values.put(MediaStore.Downloads.IS_PENDING, 1);

                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    throw new IllegalStateException("MediaStore.Downloads insert returned null");
                }
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new IllegalStateException("Cannot open output stream");
                    out.write(bytes);
                    out.flush();
                }

                ContentValues done = new ContentValues();
                done.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, done, null, null);

                savedUri = uri;
                savedLocation = "Downloads/" + fileName;
            } else {
                // Android 9 and below: save to public Downloads if writable, else app cache
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (!dir.exists()) dir.mkdirs();
                File outFile = new File(dir, fileName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                savedUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", outFile);
                savedLocation = outFile.getAbsolutePath();
            }
        } catch (Exception e) {
            Log.w(TAG, "Direct Downloads save failed, falling back to cache FileProvider", e);
            try {
                File cacheDir = new File(ctx.getCacheDir(), "exports");
                if (!cacheDir.exists()) cacheDir.mkdirs();
                File outFile = new File(cacheDir, fileName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                savedUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", outFile);
                savedLocation = "App Cache (use Share to save)";
            } catch (Exception ex) {
                call.reject("Could not save file: " + ex.getMessage());
                return;
            }
        }

        if (openShare && savedUri != null) {
            try {
                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(mimeType);
                shareIntent.putExtra(Intent.EXTRA_STREAM, savedUri);
                shareIntent.putExtra(Intent.EXTRA_SUBJECT, shareTitle);
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                Intent chooser = Intent.createChooser(shareIntent, shareTitle);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(chooser);
            } catch (Exception e) {
                Log.w(TAG, "Share sheet failed, but file was saved to " + savedLocation, e);
            }
        }

        JSObject ret = new JSObject();
        ret.put("savedLocation", savedLocation);
        ret.put("uri", savedUri != null ? savedUri.toString() : "");
        call.resolve(ret);
    }
}
