import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, deleteUser, setPersistence, browserLocalPersistence, inMemoryPersistence, updatePassword,
  EmailAuthProvider, reauthenticateWithCredential, sendPasswordResetEmail, sendEmailVerification
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, collectionGroup,
  query, orderBy, limit, where, getDocs, onSnapshot, runTransaction, serverTimestamp,
  writeBatch, Timestamp, increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js?v=20261129-4";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
auth.languageCode = "tr"; // doğrulama ve şifre e-postaları Türkçe gelsin
export const db = getFirestore(app);
setPersistence(auth, browserLocalPersistence).catch(() => {});

// Yönetici müşteri hesabı açarken kendi oturumu kapanmasın diye ikincil uygulama
let _secondary = null;
export function secondaryAuth() {
  if (!_secondary) {
    const sApp = initializeApp(firebaseConfig, "secondary");
    _secondary = getAuth(sApp);
    setPersistence(_secondary, inMemoryPersistence).catch(() => {});
  }
  return _secondary;
}

export const DEFAULT_CAMPAIGN = { requiredPurchases: 5, rewardCount: 1, storeName: "Sadakat Kartı", rewardDelayHours: 3 };

export {
  onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, deleteUser,
  updatePassword, EmailAuthProvider, reauthenticateWithCredential, sendPasswordResetEmail, sendEmailVerification,
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, orderBy,
  limit, where, getDocs, onSnapshot, runTransaction, serverTimestamp, writeBatch, Timestamp, increment
};
