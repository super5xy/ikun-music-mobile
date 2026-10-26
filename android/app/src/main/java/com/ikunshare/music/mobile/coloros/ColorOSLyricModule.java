package com.ikunshare.music.mobile.coloros;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.IBinder;
import android.util.Log;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.guichaguri.trackplayer.service.MusicBinder;
import com.guichaguri.trackplayer.service.MusicService;
import com.guichaguri.trackplayer.service.Utils;

import org.json.JSONObject;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;

/**
 * Publishes the public ColorOS lyricInfo contract on TrackPlayer's existing
 * MediaSession. It deliberately does not create a second MediaSession.
 */
public class ColorOSLyricModule extends ReactContextBaseJavaModule implements ServiceConnection {
  private static final String MODULE_NAME = "ColorOSLyricModule";
  private static final String LOG_TAG = "ColorOSLyric";
  private static final int MAX_PAYLOAD_BYTES = 450 * 1024;

  private final ReactApplicationContext reactContext;
  private final ArrayDeque<Runnable> pendingOperations = new ArrayDeque<>();
  private MusicBinder binder;
  private boolean isBinding;
  private int lastGeneration = -1;

  ColorOSLyricModule(ReactApplicationContext reactContext) {
    super(reactContext);
    this.reactContext = reactContext;
  }

  @Override
  public String getName() {
    return MODULE_NAME;
  }

  @ReactMethod
  public void publish(String payload, int generation, Promise promise) {
    if (payload == null || payload.isEmpty()) {
      promise.resolve(false);
      return;
    }

    if (payload.getBytes(StandardCharsets.UTF_8).length > MAX_PAYLOAD_BYTES) {
      // Keep the existing media metadata intact when a lyric is too large for Binder.
      promise.resolve(false);
      return;
    }

    try {
      new JSONObject(payload);
    } catch (Exception error) {
      promise.reject("invalid_lyric_payload", error);
      return;
    }

    enqueue(() -> {
      try {
        boolean published = publishToSession(payload, generation);
        Log.d(LOG_TAG, "publish generation=" + generation + " success=" + published);
        promise.resolve(published);
      } catch (Exception error) {
        Log.w(LOG_TAG, "publish failed: " + error.getClass().getSimpleName() + ": " + error.getMessage());
        promise.reject("publish_lyric_failed", error);
      }
    });
  }

  private void enqueue(Runnable operation) {
    if (binder != null) {
      try {
        binder.post(operation);
      } catch (Exception error) {
        operation.run();
      }
      return;
    }

    pendingOperations.add(operation);
    connectToTrackPlayer();
  }

  private void connectToTrackPlayer() {
    if (isBinding) return;

    try {
      // TrackPlayer already owns this service. Do not call startService here:
      // MusicService creates a new MusicManager in onStartCommand, which would
      // give us a second MediaSession instead of the active playback session.
      Intent bindIntent = new Intent(reactContext, MusicService.class);
      bindIntent.setAction(Utils.CONNECT_INTENT);
      if (!reactContext.bindService(bindIntent, this, Context.BIND_AUTO_CREATE)) {
        throw new IllegalStateException("Unable to bind TrackPlayer service");
      }
      isBinding = true;
    } catch (Exception error) {
      while (!pendingOperations.isEmpty()) {
        // The operation owns its Promise and will report the connection failure.
        pendingOperations.remove().run();
      }
    }
  }

  @Override
  public void onServiceConnected(ComponentName name, IBinder service) {
    binder = (MusicBinder) service;
    isBinding = false;

    while (!pendingOperations.isEmpty()) {
      Runnable operation = pendingOperations.remove();
      try {
        binder.post(operation);
      } catch (Exception error) {
        operation.run();
      }
    }
  }

  @Override
  public void onServiceDisconnected(ComponentName name) {
    binder = null;
    isBinding = false;
  }

  public void onCatalystInstanceDestroy() {
    if (isBinding) {
      try {
        reactContext.unbindService(this);
      } catch (Exception ignored) {
        // The service may already have disconnected during React reload.
      }
    }
    binder = null;
    isBinding = false;
    pendingOperations.clear();
  }

  private boolean publishToSession(String payload, int generation) throws Exception {
    if (generation < lastGeneration) return false;
    if (binder == null) return false;

    Object manager = getPrivateField(binder, "manager");
    if (manager == null) return false;
    Object metadataManager = invoke(manager, "getMetadata");
    Object session = invoke(metadataManager, "getSession");
    Object controller = invoke(session, "getController");
    Object current = invoke(controller, "getMetadata");

    Object metadata = createMetadataBuilder(current);
    invoke(metadata, "putString", new Class<?>[] { String.class, String.class }, "lyricInfo", payload);
    Object builtMetadata = invoke(metadata, "build");
    invokeCompatible(session, "setMetadata", builtMetadata);

    // TrackPlayer rebuilds its previous metadata on every playback-state update.
    // Keep the custom key in that builder as well, otherwise pause/seek immediately
    // removes lyricInfo from the active MediaSession.
    setPrivateField(metadataManager, "prevMetadata", metadata);
    lastGeneration = generation;
    return true;
  }

  private static Object createMetadataBuilder(Object current) throws Exception {
    if (current != null) {
      Class<?> builderClass = Class.forName(current.getClass().getName() + "$Builder");
      return builderClass.getConstructor(current.getClass()).newInstance(current);
    }

    String[] metadataClasses = {
      "android.support.v4.media.MediaMetadataCompat",
      "androidx.media.MediaMetadataCompat"
    };
    for (String metadataClassName : metadataClasses) {
      try {
        Class<?> metadataClass = Class.forName(metadataClassName);
        Class<?> builderClass = Class.forName(metadataClassName + "$Builder");
        return builderClass.getConstructor().newInstance();
      } catch (ClassNotFoundException ignored) {
        // Try the other MediaCompat namespace used by different AndroidX versions.
      }
    }
    throw new ClassNotFoundException("MediaMetadataCompat");
  }

  private static Object getPrivateField(Object target, String fieldName) throws Exception {
    Class<?> type = target.getClass();
    while (type != null) {
      try {
        Field field = type.getDeclaredField(fieldName);
        field.setAccessible(true);
        return field.get(target);
      } catch (NoSuchFieldException ignored) {
        type = type.getSuperclass();
      }
    }
    throw new NoSuchFieldException(fieldName);
  }

  private static void setPrivateField(Object target, String fieldName, Object value) throws Exception {
    Class<?> type = target.getClass();
    while (type != null) {
      try {
        Field field = type.getDeclaredField(fieldName);
        field.setAccessible(true);
        field.set(target, value);
        return;
      } catch (NoSuchFieldException ignored) {
        type = type.getSuperclass();
      }
    }
    throw new NoSuchFieldException(fieldName);
  }

  private static Object invoke(Object target, String methodName) throws Exception {
    Method method = target.getClass().getMethod(methodName);
    method.setAccessible(true);
    return method.invoke(target);
  }

  private static Object invoke(
    Object target,
    String methodName,
    Class<?>[] parameterTypes,
    Object... arguments
  ) throws Exception {
    Method method = target.getClass().getMethod(methodName, parameterTypes);
    method.setAccessible(true);
    return method.invoke(target, arguments);
  }

  private static Object invokeCompatible(Object target, String methodName, Object argument)
    throws Exception {
    for (Method method : target.getClass().getMethods()) {
      if (!method.getName().equals(methodName) || method.getParameterTypes().length != 1) continue;
      if (!method.getParameterTypes()[0].isAssignableFrom(argument.getClass())) continue;
      method.setAccessible(true);
      return method.invoke(target, argument);
    }
    throw new NoSuchMethodException(methodName);
  }
}
