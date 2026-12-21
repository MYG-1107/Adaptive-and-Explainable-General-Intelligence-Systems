// Firebase web configuration for the AEGIS Journal project.
// Firebase web API keys identify the project; they are not administrator credentials.
// Keep Security Rules deployed and App Check enforcement enabled for public application writes.
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getFunctions } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-functions.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-check.js";

export const firebaseConfig = Object.freeze({
  apiKey: "AIzaSyA3jNQTJJYG1uPe3XoUQofuaNb5wqC7uI8",
  authDomain: "aegis-journal-77b8e.firebaseapp.com",
  projectId: "aegis-journal-77b8e",
  storageBucket: "aegis-journal-77b8e.firebasestorage.app",
  messagingSenderId: "823299969909",
  appId: "1:823299969909:web:59f342943d195a05f0393c",
  measurementId: "G-4BMWL0JJGD"
});

export const isFirebaseConfigured =
  firebaseConfig.projectId === "aegis-journal-77b8e" &&
  firebaseConfig.apiKey.length > 20 &&
  firebaseConfig.appId.startsWith("1:");

export const firebaseApp = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);

// Public web site key for the AEGIS Firebase App Check registration.
// The matching Google Cloud credential stays in Google Cloud / Firebase Console only.
export const APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY = "6LedFE0uAAAAAJekQVVQOzqOqbzlpfm67SUcus7B";
// Firestore App Check enforcement was enabled in Firebase Console by the project owner.
// Keep this true only while enforcement remains enabled for the AEGIS Firestore API.
export const FIRESTORE_APP_CHECK_ENFORCED = true;
const hasAppCheckSiteKey =
  Boolean(APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY) &&
  !APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY.startsWith("YOUR_");

export const firebaseAppCheck = hasAppCheckSiteKey
  ? initializeAppCheck(firebaseApp, {
      provider: new ReCaptchaEnterpriseProvider(APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY),
      isTokenAutoRefreshEnabled: true
    })
  : null;

export const firebaseAuth = getAuth(firebaseApp);
export const firestore = getFirestore(firebaseApp);
export const firebaseFunctions = getFunctions(firebaseApp, "europe-west1");
export const firebaseStorage = getStorage(firebaseApp);

export const FIREBASE_FUNCTIONS_REGION = "europe-west1";
// Keep public acknowledgement uploads disabled until Cloud Storage App Check enforcement
// has been enabled in Firebase Console → App Check → APIs → Cloud Storage.
export const FIREBASE_STORAGE_APP_CHECK_ENFORCED = false;
export const FIREBASE_STORAGE_REQUIRES_BLAZE = true;
export const FIREBASE_FUNCTIONS_REQUIRE_BLAZE = true;
