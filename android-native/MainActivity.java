package au.com.brumbys.pakenham.orders;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OrderAlarmPlugin.class);
        registerPlugin(NiimbotBlePlugin.class);
        registerPlugin(NativeFileExportPlugin.class);
        super.onCreate(savedInstanceState);
        handleWakeFlags(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleWakeFlags(intent);
    }

    private void handleWakeFlags(Intent intent) {
        if (intent != null && intent.getBooleanExtra("fromAlarm", false)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                setShowWhenLocked(true);
                setTurnScreenOn(true);
            } else {
                getWindow().addFlags(
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                    | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                );
            }
        }
    }
}
