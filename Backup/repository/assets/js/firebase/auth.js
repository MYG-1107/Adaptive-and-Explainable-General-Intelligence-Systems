import {
  createUserWithEmailAndPassword,
  deleteUser,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { firebaseAuth, firestore } from "./config.js";

const portalUrl = () => new URL("/portal/", window.location.origin).toString();
const emailActionSettings = () => ({
  url: portalUrl(),
  handleCodeInApp: false
});

export async function registerAuthor({ email, password, fullName, affiliation }) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const name = String(fullName || "").trim();
  if (!normalizedEmail || !name || String(password || "").length < 10) {
    throw new Error("Enter your name, a valid email address and a password of at least 10 characters.");
  }

  const credential = await createUserWithEmailAndPassword(firebaseAuth, normalizedEmail, password);
  try {
    await setDoc(doc(firestore, "users", credential.user.uid), {
      uid: credential.user.uid,
      email: normalizedEmail,
      fullName: name,
      affiliation: String(affiliation || "").trim(),
      role: "author",
      approvalStatus: "not_required",
      publicProfile: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await sendEmailVerification(credential.user, emailActionSettings());
    await signOut(firebaseAuth);
    return { user: credential.user, verificationSent: true };
  } catch (error) {
    // Avoid leaving an Auth account without its required initial profile.
    try {
      if (firebaseAuth.currentUser?.uid === credential.user.uid) {
        await deleteUser(credential.user);
      }
    } catch {
      // Preserve the original setup error; the orphan can be cleaned up by an administrator.
    }
    throw error;
  }
}

export async function signIn(email, password) {
  const credential = await signInWithEmailAndPassword(
    firebaseAuth,
    String(email || "").trim().toLowerCase(),
    password
  );
  if (!credential.user.emailVerified) {
    await signOut(firebaseAuth);
    throw new Error("Please verify your email address using the verification link before signing in.");
  }
  return credential;
}

export async function requestPasswordReset(email) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!normalizedEmail) throw new Error("Enter your account email address.");
  await sendPasswordResetEmail(firebaseAuth, normalizedEmail, emailActionSettings());
}

export async function getCurrentProfile() {
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  await user.reload();
  if (!user.emailVerified) {
    await signOut(firebaseAuth);
    throw new Error("Your email address is not verified. Please use the link sent to your inbox.");
  }
  const profileSnapshot = await getDoc(doc(firestore, "users", user.uid));
  if (!profileSnapshot.exists()) {
    throw new Error("Your account profile is still being prepared. Contact the AEGIS editorial office if this continues.");
  }
  return { user, profile: profileSnapshot.data() };
}

export async function signOutCurrentUser() {
  await signOut(firebaseAuth);
}
