// Firebase web configuration for the AEGIS Journal project.
// Firebase web API keys identify the project; they are not administrator credentials.
// Enforce access with Authentication, Firestore/Storage Rules, API restrictions and App Check.
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getFunctions } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-functions.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";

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
export const firebaseAuth = getAuth(firebaseApp);
export const firestore = getFirestore(firebaseApp);
export const firebaseFunctions = getFunctions(firebaseApp, "europe-west1");
export const firebaseStorage = getStorage(firebaseApp);

// The current Firebase project is on Spark. Storage and Cloud Functions are prepared
// in this repository but cannot be deployed/used until the project is upgraded to Blaze.
export const FIREBASE_FUNCTIONS_REGION = "europe-west1";
export const FIREBASE_STORAGE_REQUIRES_BLAZE = true;
export const FIREBASE_FUNCTIONS_REQUIRE_BLAZE = true;
