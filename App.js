import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, SafeAreaView, StatusBar, Platform, View, Text, TextInput, TouchableOpacity, ActivityIndicator, Alert, KeyboardAvoidingView, AppState } from 'react-native';
import { WebView } from 'react-native-webview';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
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
        if (!projectId) {
          throw new Error('Project ID not found in app.json');
        }
        token = (await Notifications.getExpoPushTokenAsync({
            projectId,
        })).data;
        console.log("Expo Push Token:", token);
    } catch (e) {
        console.log("Token fetch error: ", e);
    }
  } else {
    console.log('Must use physical device for Push Notifications');
  }

  return token;
}

export default function App() {
  const [expoPushToken, setExpoPushToken] = useState('');
  const [isAppReady, setIsAppReady] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  const webviewRef = useRef(null);

  const appState = useRef("active");

  const updateDeviceToken = async (token, sid) => {
    if (!token || !sid) return;
    try {
      console.log('Sending iOS push token to Odoo:', token);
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
            args: [token],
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
    if (!sid) return;
    try {
      console.log('Sending iOS device state to Odoo:', state);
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
            method: 'update_device_state',
            args: [state],
            kwargs: {}
          }
        })
      });
      await response.json();
    } catch (err) {
      console.warn('Odoo device state update failed:', err);
    }
  };

  useEffect(() => {
    // Setup push notifications and get token
    registerForPushNotificationsAsync().then(token => {
      if (token) setExpoPushToken(token);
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
      updateDeviceToken(expoPushToken, sessionId);
    }
  }, [expoPushToken, sessionId]);

  useEffect(() => {
    if (isLoggedIn && sessionId) {
      // İlk açılışta veya giriş yapıldığında active durumunu bildir
      updateDeviceState('active', sessionId);

      // AppState Değişim Dinleyicisi
      const handleAppStateChange = (nextAppState) => {
        const prev = appState.current;
        if (prev && typeof prev === 'string' && prev.match(/inactive|background/) && nextAppState === 'active') {
          updateDeviceState('active', sessionId);
        } else if (nextAppState === 'background') {
          updateDeviceState('background', sessionId);
        }
        appState.current = nextAppState;
      };

      const appStateSubscription = AppState.addEventListener('change', handleAppStateChange);

      // Heartbeat: Her 2 dakikada bir durumu yenile
      const heartbeatInterval = setInterval(() => {
        updateDeviceState(appState.current || 'active', sessionId);
      }, 2 * 60 * 1000);

      return () => {
        appStateSubscription.remove();
        clearInterval(heartbeatInterval);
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
    // If Odoo redirects to the login page, it means the session expired or user logged out
    if (navState.url && navState.url.includes('/web/login')) {
      await AsyncStorage.removeItem('is_logged_in');
      await AsyncStorage.removeItem('odoo_session_id');
      setIsLoggedIn(false);
      setSessionId(null);
      setUsername('');
      setPassword('');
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
  // Pass the token as a URL param so Odoo can read it immediately
  const targetUri = expoPushToken 
    ? `https://crm.hizgrup.com/web?expoPushToken=${encodeURIComponent(expoPushToken)}`
    : 'https://crm.hizgrup.com/web';

  // Inject session cookie to bypass login, and inject push token
  const injectedJavaScript = `
    ${sessionId ? `document.cookie = "session_id=${sessionId}; path=/; max-age=31536000;";` : ''}
    window.expoPushToken = '${expoPushToken}';
    true;
  `;

  const handleDownloadAndPrint = async (url) => {
    try {
      let filename = 'dokuman.pdf';
      try {
        const urlParts = url.split('/');
        const lastPart = urlParts[urlParts.length - 1].split('?')[0];
        if (lastPart && (lastPart.endsWith('.pdf') || lastPart.includes('.'))) {
          filename = lastPart;
        } else if (url.includes('/report/pdf/')) {
          const idx = url.indexOf('/report/pdf/');
          const reportParts = url.substring(idx + 12).split('/');
          const reportName = reportParts[0];
          filename = `${reportName || 'rapor'}.pdf`;
        }
      } catch (e) {
        console.warn('Filename extraction failed, using default', e);
      }

      const fileUri = `${FileSystem.documentDirectory}${filename}`;
      const headers = {};
      if (sessionId) {
        headers['Cookie'] = `session_id=${sessionId}`;
      }

      Alert.alert('İndiriliyor', 'Dosya indiriliyor, lütfen bekleyin...');

      const downloadResult = await FileSystem.downloadAsync(url, fileUri, { headers });
      
      if (downloadResult.status !== 200) {
        throw new Error(`İndirme başarısız oldu (Durum kodu: ${downloadResult.status})`);
      }

      Alert.alert(
        'Dosya İndirildi',
        'İndirilen dosyayı ne yapmak istersiniz?',
        [
          {
            text: 'Yazdır',
            onPress: async () => {
              try {
                if (downloadResult.uri.endsWith('.pdf')) {
                  await Print.printAsync({ uri: downloadResult.uri });
                } else {
                  Alert.alert('Hata', 'Doğrudan yazdırma yalnızca PDF dosyaları için desteklenmektedir. Lütfen Paylaş seçeneğini kullanın.');
                }
              } catch (err) {
                Alert.alert('Yazdırma Hatası', err.message || 'Yazdırılırken hata oluştu.');
              }
            }
          },
          {
            text: 'Paylaş / Kaydet',
            onPress: async () => {
              if (await Sharing.isAvailableAsync()) {
                await Sharing.shareAsync(downloadResult.uri);
              } else {
                Alert.alert('Hata', 'Paylaşım bu cihazda kullanılamıyor.');
              }
            }
          },
          {
            text: 'İptal',
            style: 'cancel'
          }
        ]
      );
    } catch (error) {
      Alert.alert('Hata', error.message || 'Dosya indirilirken veya yazdırılırken bir hata oluştu.');
    }
  };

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
        mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
        injectedJavaScriptBeforeContentLoaded={injectedJavaScript}
        sharedCookiesEnabled={true}
        onNavigationStateChange={handleNavigationStateChange}
        onShouldStartLoadWithRequest={(request) => {
          const isPdf = request.url.includes('/report/pdf/') || request.url.split('?')[0].endsWith('.pdf');
          if (isPdf) {
            handleDownloadAndPrint(request.url);
            return false;
          }
          return true;
        }}
        onDownload={({ nativeEvent: { downloadUrl } }) => {
          handleDownloadAndPrint(downloadUrl);
        }}
        onFileDownload={({ nativeEvent: { downloadUrl } }) => {
          handleDownloadAndPrint(downloadUrl);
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
  // Login Screen Styles
  loginContainer: {
    flex: 1,
    backgroundColor: '#fff',
  },
  headerDecoration: {
    height: '33%',
    backgroundColor: '#714B67', // odoo primary color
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
