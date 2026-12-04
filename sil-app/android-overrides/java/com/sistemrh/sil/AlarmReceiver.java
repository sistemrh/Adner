package com.sistemrh.sil;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;

public class AlarmReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    try {
      String titulo = intent.getStringExtra("titulo");
      String texto = intent.getStringExtra("texto");
      int id = intent.getIntExtra("id", 0);
      if (titulo == null) titulo = "Raider";
      if (texto == null) texto = "";

      NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      Notification.Builder builder;
      if (Build.VERSION.SDK_INT >= 26) {
        NotificationChannel canal = new NotificationChannel("tiz_avisos", "Avisos da Tiz", NotificationManager.IMPORTANCE_HIGH);
        canal.enableVibration(true);
        canal.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
          new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
        nm.createNotificationChannel(canal);
        builder = new Notification.Builder(context, "tiz_avisos");
      } else {
        builder = new Notification.Builder(context);
        builder.setPriority(Notification.PRIORITY_HIGH)
          .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
          .setVibrate(new long[]{0, 400, 200, 400, 200, 400});
      }

      Intent abrir = new Intent(context, MainActivity.class);
      abrir.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      PendingIntent pi = PendingIntent.getActivity(context, id, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

      builder.setContentTitle(titulo)
        .setContentText(texto)
        .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
        .setAutoCancel(true)
        .setContentIntent(pi);
      if (Build.VERSION.SDK_INT < 29) {
        builder.setFullScreenIntent(pi, true);
      }

      nm.notify(id, builder.build());
    } catch (Exception e) {
      // nunca derrubar o app por causa de um aviso
    }
  }
}
