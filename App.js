import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, SafeAreaView, StatusBar, Platform, View, Text, TextInput, TouchableOpacity, ActivityIndicator, Alert, KeyboardAvoidingView, AppState } from 'react-native';
import { WebView } from 'react-native-webview';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';

let FileSystem;
try {
  FileSystem = require('expo-file-system/legacy');
} catch (e) {
  FileSystem = require('expo-file-system');
}
import * as Sharing from 'expo-sharing';
import RNCallKeep from 'react-native-callkeep';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

async function registerForPushNotificationsAsync() {
  let token;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#FF231F7C',
    });
  }

  if (Device.isDevice) {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') {
      console.log('Failed to get push token for push notification!');
      return null;
    }
    
    try {
        const projectId = Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
        if (projectId) {
          token = (await Notifications.getExpoPushTokenAsync({
              projectId,
          })).data;
        }
    } catch (e) {
        console.log("Expo Token fetch error: ", e);
    }

    let apnsToken = null;
    if (Platform.OS === 'ios') {
      try {
        const apnsObj = await Notifications.getDevicePushTokenAsync();
        apnsToken = typeof apnsObj?.data === 'string' ? apnsObj.data : null;
        console.log("Native iOS APNs Device Token:", apnsToken);
      } catch (apnsErr) {
        console.log("Native APNs Token fetch error: ", apnsErr);
      }
    }

    return { token, apnsToken };
  } else {
    console.log('Must use physical device for Push Notifications');
  }

  return { token: null, apnsToken: null };
}

export default function App() {
  const [expoPushToken, setExpoPushToken] = useState('');
  const [apnsDeviceToken, setApnsDeviceToken] = useState('');
  const [isAppReady, setIsAppReady] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  const webviewRef = useRef(null);
  const appState = useRef("active");

  const updateDeviceToken = async (token, apnsToken, sid) => {
    if (!token || !sid) return;
    try {
      console.log('Sending iOS tokens to Odoo:', token, apnsToken);
      const response = await fetch('https://crm.hizgrup.com/web/dataset/call_kw', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cookie': `session_id=${sid}`,
          'X-Openerp-Session-Id': sid
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          params: {
            model: 'res.users',
            method: 'update_device_token',
            args: [token, apnsToken],
            kwargs: {}
          }
        })
      });
      const data = await response.json();
      if (data.error) {
        console.warn('Odoo device token update failed (response error):', data.error);
      } else {
        console.log('Odoo device token updated successfully:', data.result);
      }
    } catch (err) {
      console.warn('Odoo device token update failed:', err);
    }
  };



  const updateDeviceState = async (state, sid) => {
    if (!sid || state !== 'active') return; // Only update when active to avoid iOS background SIGKILL
    try {
      console.log('Sending iOS device state to Odoo:', state);
      await fetch('https://crm.hizgrup.com/web/dataset/call_kw', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cookie': `session_id=${sid}`,
          'X-Openerp-Session-Id': sid
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          params: {
            model: 'res.users',
            method: 'update_device_state',
            args: [state],
            kwargs: {}
          }
        })
      });
    } catch (err) {
      console.warn('Odoo device state update failed:', err);
    }
  };

  const handleFileDownload = async (url, filenameHint) => {
    try {
      let cleanFilename = filenameHint || 'indirilen_dosya';
      if (!cleanFilename.includes('.')) {
        if (url.includes('.pdf')) cleanFilename += '.pdf';
        else if (url.includes('.png')) cleanFilename += '.png';
        else if (url.includes('.jpg') || url.includes('.jpeg')) cleanFilename += '.jpg';
        else cleanFilename += '.pdf';
      }

      const localUri = `${FileSystem.documentDirectory}${Date.now()}_${cleanFilename}`;

      const downloadRes = await FileSystem.downloadAsync(url, localUri, {
        headers: sessionId ? { 'Cookie': `session_id=${sessionId}` } : {}
      });

      if (downloadRes.status === 200) {
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(downloadRes.uri);
        } else {
          Alert.alert('Başarılı', 'Dosya indirildi: ' + cleanFilename);
        }
      } else {
        Alert.alert('İndirme Hatası', 'Dosya indirilemedi (Sunucu yanıtı: ' + downloadRes.status + ')');
      }
    } catch (error) {
      console.error('File download error:', error);
      Alert.alert('Hata', 'Dosya indirilirken bir sorun oluştu.');
    }
  };

  const handleBase64Download = async (base64Data, filenameHint) => {
    try {
      let cleanFilename = filenameHint || 'trendyol_barkod.pdf';
      if (!cleanFilename.includes('.')) cleanFilename += '.pdf';

      const pureBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      const localUri = `${FileSystem.documentDirectory}${Date.now()}_${cleanFilename}`;

      await FileSystem.writeAsStringAsync(localUri, pureBase64, {
        encoding: FileSystem.EncodingType.Base64,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(localUri);
      } else {
        Alert.alert('Başarılı', 'Dosya kaydedildi: ' + cleanFilename);
      }
    } catch (error) {
      console.error('Base64 download error:', error);
      Alert.alert('Hata', 'Barkod dosyası kaydedilirken bir sorun oluştu.');
    }
  };

  useEffect(() => {
    // Setup push notifications and get tokens
    registerForPushNotificationsAsync().then(({ token, apnsToken }) => {
      if (token) setExpoPushToken(token);
      if (apnsToken) setApnsDeviceToken(apnsToken);
    });

    // Check login state
    const checkLoginState = async () => {
      try {
        const loggedIn = await AsyncStorage.getItem('is_logged_in');
        const storedSession = await AsyncStorage.getItem('odoo_session_id');
        if (loggedIn === 'true') {
          setIsLoggedIn(true);
          if (storedSession) {
            setSessionId(storedSession);
          }
        }
      } catch (e) {
        console.error('AsyncStorage error', e);
      } finally {
        setIsAppReady(true);
      }
    };

    checkLoginState();
  }, []);

  useEffect(() => {
    if (expoPushToken && sessionId) {
      updateDeviceToken(expoPushToken, apnsDeviceToken, sessionId);
    }
  }, [expoPushToken, apnsDeviceToken, sessionId]);

  const pendingCallDataRef = useRef(null);

  // Initialize Apple CallKit (RNCallKeep)
  useEffect(() => {
    const options = {
      ios: {
        appName: 'HIZGRUP',
        supportsVideo: false,
        maximumCallGroups: '1',
        maximumCallsPerCallGroup: '1',
      },
      android: {
        alertTitle: 'İzin Gereklidir',
        alertDescription: 'Arama yapabilmeniz ve gelen çağrıları görebilmeniz için izin gereklidir.',
        buttonPhoneAccount: 'AYARLAR',
        buttonTitle: 'TAMAM',
      }
    };

    try {
      RNCallKeep.setup(options).then(() => {
        RNCallKeep.setAvailable(true);
      });
    } catch (err) {
      console.warn('CallKeep setup error:', err);
    }

    // Answer call action from native iOS CallKit screen
    const onAnswerCallAction = ({ callUUID }) => {
      console.log('Native CallKit Answer Pressed:', callUUID);
      RNCallKeep.backToForeground();
      if (webviewRef.current && pendingCallDataRef.current) {
        const data = pendingCallDataRef.current;
        webviewRef.current.injectJavaScript(`
          (function() {
            var attempts = 0;
            function tryOpen() {
              if (window.hg_voip_open_call_modal) {
                window.hg_voip_open_call_modal(${JSON.stringify(data)});
              } else if (attempts < 60) {
                attempts++;
                setTimeout(tryOpen, 50);
              }
            }
            tryOpen();
          })();
          true;
        `);
      }
    };

    // End call action from native iOS CallKit screen
    const onEndCallAction = ({ callUUID }) => {
      console.log('Native CallKit End Pressed:', callUUID);
      RNCallKeep.endCall(callUUID);
      pendingCallDataRef.current = null;
    };

    RNCallKeep.addEventListener('answerCall', onAnswerCallAction);
    RNCallKeep.addEventListener('endCall', onEndCallAction);

    return () => {
      try { RNCallKeep.removeEventListener('answerCall'); } catch (e) {}
      try { RNCallKeep.removeEventListener('endCall'); } catch (e) {}
    };
  }, []);

  const displayCallKitCall = (data) => {
    try {
      if (!data || data.type !== 'incoming_call') return;
      
      // If app is currently active (in foreground), open in-app modal directly without CallKit reload
      if (appState.current === 'active') {
        if (webviewRef.current) {
          webviewRef.current.injectJavaScript(`
            (function() {
              var attempts = 0;
              function tryOpen() {
                if (window.hg_voip_open_call_modal) {
                  window.hg_voip_open_call_modal(${JSON.stringify(data)});
                } else if (attempts < 60) {
                  attempts++;
                  setTimeout(tryOpen, 50);
                }
              }
              tryOpen();
            })();
            true;
          `);
        }
        return;
      }

      // If app is in background or locked, display native CallKit UI
      const callUUID = 'call_' + Date.now();
      const callerName = data.caller_name || data.number || 'Gelen VoIP Çağrısı';
      const handle = String(data.number || 'VoIP');
      pendingCallDataRef.current = data;
      RNCallKeep.displayIncomingCall(callUUID, handle, callerName, 'generic', false);
    } catch (err) {
      console.warn('Display CallKit incoming call error (safe catch):', err);
    }
  };

  useEffect(() => {
    // Trigger CallKit/In-app modal on notification arrival
    const notificationSubscription = Notifications.addNotificationReceivedListener(notification => {
      try {
        const data = notification?.request?.content?.data;
        if (data && data.type === 'incoming_call') {
          displayCallKitCall(data);
        }
      } catch (e) {
        console.warn('Notification listener error:', e);
      }
    });

    // Listen for notification responses (user tapping a push notification)
    const responseSubscription = Notifications.addNotificationResponseReceivedListener(response => {
      try {
        const data = response?.notification?.request?.content?.data;
        if (data && data.type === 'incoming_call') {
          console.log('Incoming VoIP call push notification tapped:', data);
          displayCallKitCall(data);
        }
      } catch (e) {
        console.warn('Notification response listener error:', e);
      }
    });

    return () => {
      try {
        if (notificationSubscription && typeof notificationSubscription.remove === 'function') {
          notificationSubscription.remove();
        } else if (Notifications.removeNotificationSubscription) {
          Notifications.removeNotificationSubscription(notificationSubscription);
        }
      } catch (e) {}
      try {
        if (responseSubscription && typeof responseSubscription.remove === 'function') {
          responseSubscription.remove();
        } else if (Notifications.removeNotificationSubscription) {
          Notifications.removeNotificationSubscription(responseSubscription);
        }
      } catch (e) {}
    };
  }, []);

  useEffect(() => {
    if (isLoggedIn && sessionId) {
      // Send active state on launch/login
      updateDeviceState('active', sessionId);

      // Heartbeat every 60 seconds while active
      const heartbeatInterval = setInterval(() => {
        if (appState.current === 'active') {
          updateDeviceState('active', sessionId);
        }
      }, 60000);

      const handleAppStateChange = (nextAppState) => {
        if (nextAppState === 'active') {
          updateDeviceState('active', sessionId);
        }
        appState.current = nextAppState;
      };

      const appStateSubscription = AppState.addEventListener('change', handleAppStateChange);

      return () => {
        clearInterval(heartbeatInterval);
        try {
          if (appStateSubscription && typeof appStateSubscription.remove === 'function') {
            appStateSubscription.remove();
          } else if (AppState.removeEventListener) {
            AppState.removeEventListener('change', handleAppStateChange);
          }
        } catch (e) {}
      };
    }
  }, [isLoggedIn, sessionId]);

  const handleLogin = async () => {
    if (!username || !password) {
      Alert.alert('Hata', 'Kullanıcı adı ve şifre boş bırakılamaz.');
      return;
    }

    setLoginLoading(true);
    try {
      const response = await fetch('https://crm.hizgrup.com/web/session/authenticate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          params: {
            db: 'service_system',
            login: username.trim(),
            password: password
          }
        })
      });
      
      const data = await response.json();
      
      if (data.error) {
        throw new Error(data.error.data?.message || 'Giriş başarısız.');
      }
      
      if (data.result && data.result.uid) {
        const sid = data.result.session_id;
        if (sid) {
          await AsyncStorage.setItem('odoo_session_id', sid);
          setSessionId(sid);
        }
        await AsyncStorage.setItem('is_logged_in', 'true');
        setIsLoggedIn(true);
      } else {
        throw new Error('Geçersiz kullanıcı bilgileri.');
      }
    } catch (error) {
      Alert.alert('Giriş Başarısız', error.message || 'Lütfen bilgilerinizi kontrol edip tekrar deneyin.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleNavigationStateChange = async (navState) => {
    // If Odoo redirects to the login page, session expired or user logged out
    if (navState.url && navState.url.includes('/web/login')) {
      await AsyncStorage.removeItem('is_logged_in');
      await AsyncStorage.removeItem('odoo_session_id');
      setIsLoggedIn(false);
      setSessionId(null);
      setUsername('');
      setPassword('');
    }
  };

  const handleWebViewMessage = (event) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'FILE_DOWNLOAD' && data.url) {
        if (data.url.startsWith('blob:')) {
          // Handled via BASE64_DOWNLOAD
        } else {
          handleFileDownload(data.url, data.filename);
        }
      } else if (data.type === 'BASE64_DOWNLOAD' && data.base64Data) {
        handleBase64Download(data.base64Data, data.filename);
      }
    } catch (err) {
      // Non-JSON message, ignore
    }
  };

  if (!isAppReady) {
    return (
      <View style={[styles.container, styles.centerAll]}>
        <ActivityIndicator size="large" color="#714B67" />
      </View>
    );
  }

  // NATIVE LOGIN SCREEN
  if (!isLoggedIn) {
    return (
      <KeyboardAvoidingView 
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.loginContainer}
      >
        <StatusBar barStyle="dark-content" />
        
        <View style={styles.headerDecoration}>
          <View style={styles.logoBox}>
            <Text style={styles.logoText}>hg</Text>
          </View>
        </View>

        <View style={styles.formContainer}>
          <View style={styles.titleContainer}>
            <Text style={styles.titleText}>Hoş Geldiniz</Text>
            <Text style={styles.subtitleText}>Hız Grup portalına giriş yapmak için bilgilerinizi giriniz.</Text>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>E-POSTA ADRESİ</Text>
            <TextInput
              style={styles.input}
              value={username}
              onChangeText={setUsername}
              placeholder="E-posta adresiniz"
              placeholderTextColor="#9CA3AF"
              autoCapitalize="none"
              keyboardType="email-address"
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>ŞİFRE</Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor="#9CA3AF"
              secureTextEntry
            />
          </View>

          <TouchableOpacity 
            style={styles.loginButton}
            onPress={handleLogin}
            disabled={loginLoading}
            activeOpacity={0.8}
          >
            {loginLoading ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text style={styles.loginButtonText}>GİRİŞ YAP</Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    );
  }

  // WEBVIEW SCREEN (Logged In)
  const targetUri = expoPushToken 
    ? `https://crm.hizgrup.com/web?expoPushToken=${encodeURIComponent(expoPushToken)}`
    : 'https://crm.hizgrup.com/web';

  const injectedJavaScript = `
    ${sessionId ? `document.cookie = "session_id=${sessionId}; path=/; max-age=31536000;";` : ''}
    window.expoPushToken = '${expoPushToken}';
    window.apnsDeviceToken = '${apnsDeviceToken}';

    // Automatic device token & active status synchronization inside WebView WebKit session
    (function() {
      function syncDevice() {
        var token = '${expoPushToken}';
        var apnsToken = '${apnsDeviceToken}';
        if (token) {
          fetch('/web/dataset/call_kw', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              params: { model: 'res.users', method: 'update_device_token', args: [token, apnsToken], kwargs: {} }
            })
          }).catch(function(e) {});
        }
        fetch('/web/dataset/call_kw', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            params: { model: 'res.users', method: 'update_device_state', args: ['active'], kwargs: {} }
          })
        }).catch(function(e) {});
      }

      setTimeout(syncDevice, 1500);
      setInterval(syncDevice, 60000);
    })();

    // Blob and File download listener for Trendyol barcodes & Odoo attachments
    (function() {
      function processBlobUrl(blobUrl, filename) {
        fetch(blobUrl)
          .then(function(res) { return res.blob(); })
          .then(function(blob) {
            var reader = new FileReader();
            reader.onloadend = function() {
              if (reader.result) {
                window.ReactNativeWebView.postMessage(JSON.stringify({
                  type: 'BASE64_DOWNLOAD',
                  base64Data: reader.result,
                  filename: filename || 'trendyol_barkod.pdf'
                }));
              }
            };
            reader.readAsDataURL(blob);
          })
          .catch(function(err) {
            console.error('Blob conversion error:', err);
          });
      }

      // Intercept window.open for blob URLs
      var origOpen = window.open;
      window.open = function(url, target, features) {
        if (url && typeof url === 'string' && url.startsWith('blob:')) {
          processBlobUrl(url, 'trendyol_barkod.pdf');
          return null;
        }
        return origOpen.apply(this, arguments);
      };

      document.addEventListener('click', function(e) {
        var target = e.target;
        while (target && target.tagName !== 'A') {
          target = target.parentElement;
        }
        if (target && target.href) {
          var href = target.href;
          var filename = target.getAttribute('download') || 'trendyol_barkod.pdf';

          if (href.startsWith('blob:')) {
            e.preventDefault();
            e.stopPropagation();
            processBlobUrl(href, filename);
          } else if (target.hasAttribute('download') || href.includes('/web/content') || href.includes('download=true') || href.endsWith('.pdf') || href.endsWith('.png') || href.endsWith('.jpg')) {
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'FILE_DOWNLOAD',
              url: href,
              filename: filename
            }));
          }
        }
      }, true);
    })();

    true;
  `;

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />
      <WebView 
        ref={webviewRef}
        source={{ uri: targetUri }} 
        style={styles.webview}
        allowsBackForwardNavigationGestures={true}
        bounces={false}
        allowsInlineMediaPlayback={true}
        mediaPlaybackRequiresUserAction={false}
        injectedJavaScriptBeforeContentLoaded={injectedJavaScript}
        sharedCookiesEnabled={true}
        onNavigationStateChange={handleNavigationStateChange}
        onMessage={handleWebViewMessage}
        onFileDownload={({ nativeEvent: { downloadUrl } }) => {
          if (downloadUrl) {
            handleFileDownload(downloadUrl, 'trendyol_barkod.pdf');
          }
        }}
        startInLoadingState={true}
        renderLoading={() => (
          <View style={[StyleSheet.absoluteFill, styles.centerAll, { backgroundColor: '#fff' }]}>
            <ActivityIndicator size="large" color="#714B67" />
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  centerAll: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  webview: {
    flex: 1,
  },
  loginContainer: {
    flex: 1,
    backgroundColor: '#fff',
  },
  headerDecoration: {
    height: '33%',
    backgroundColor: '#714B67',
    borderBottomLeftRadius: 40,
    borderBottomRightRadius: 40,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 40,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 5,
  },
  logoBox: {
    width: 112,
    height: 112,
    backgroundColor: '#fff',
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 5,
  },
  logoText: {
    color: '#714B67',
    fontSize: 48,
    fontWeight: '800',
    letterSpacing: -2,
  },
  formContainer: {
    flex: 1,
    paddingHorizontal: 32,
    paddingTop: 48,
  },
  titleContainer: {
    marginBottom: 32,
  },
  titleText: {
    fontSize: 30,
    fontWeight: '800',
    color: '#1F2937',
    letterSpacing: -0.5,
  },
  subtitleText: {
    color: '#6B7280',
    marginTop: 8,
    fontSize: 16,
    fontWeight: '500',
  },
  inputGroup: {
    marginBottom: 20,
  },
  label: {
    fontSize: 14,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 8,
    marginLeft: 4,
    letterSpacing: 0.5,
  },
  input: {
    width: '100%',
    backgroundColor: '#F9FAFB',
    borderColor: '#F3F4F6',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 20,
    paddingVertical: 16,
    color: '#1F2937',
    fontSize: 16,
    fontWeight: '500',
  },
  loginButton: {
    width: '100%',
    backgroundColor: '#714B67',
    borderRadius: 16,
    paddingVertical: 16,
    marginTop: 32,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#714B67',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  loginButtonText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 18,
    letterSpacing: 0.5,
  },
});
