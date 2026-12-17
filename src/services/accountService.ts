import { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AccountStatus,
  ADMIN_EMAIL,
  ALL_FEATURE_KEYS,
  DEFAULT_PROMO_CONFIG,
  FREE_PLAN_FEATURES,
  getDiscountedPlanPrice,
  PaidPlanId,
  PlanId,
  PRICING_PLANS,
  PromoConfig,
  QRIS_MERCHANT,
  RequestStatus,
  UserRole,
} from '../config/plans';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { WorkspaceMode } from '../types/pdf';

export interface UserAccountDoc {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  accountStatus: AccountStatus;
  planId: PlanId;
  allowedFeatures: WorkspaceMode[];
  requestedFeatures: WorkspaceMode[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  activatedAt?: Timestamp;
  activatedBy?: string;
}

export interface ActivationRequestDoc {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  planId: PaidPlanId;
  planName: string;
  amountIdr: number;
  requestedFeatures: WorkspaceMode[];
  payerName: string;
  paymentRef: string;
  note: string;
  qrisMerchant: string;
  proofImageDataUrl?: string;
  isUpgrade?: boolean;
  status: RequestStatus;
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AdminNotificationDoc {
  id: string;
  type: 'new_payment_request';
  requestId: string;
  userId: string;
  userEmail: string;
  userName: string;
  planId: PaidPlanId;
  planName: string;
  amountIdr: number;
  requestedFeatures: WorkspaceMode[];
  isUpgrade?: boolean;
  targetAdminEmail: string;
  read: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

function sanitizeText(raw: string | null | undefined, maxLen: number, fallback = ''): string {
  const cleaned = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function sanitizeFeatureList(list: WorkspaceMode[]): WorkspaceMode[] {
  const validSet = new Set<WorkspaceMode>(ALL_FEATURE_KEYS);
  const unique: WorkspaceMode[] = [];
  for (const item of list) {
    if (validSet.has(item) && !unique.includes(item)) {
      unique.push(item);
    }
  }
  return unique.slice(0, ALL_FEATURE_KEYS.length);
}

function makeFirestoreSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export function isBootstrappedAdminEmail(email: string | null | undefined): boolean {
  return (email ?? '').toLowerCase() === ADMIN_EMAIL.toLowerCase();
}

const inFlightEnsureAccount = new Map<string, Promise<UserAccountDoc>>();

export function ensureUserAccount(user: User): Promise<UserAccountDoc> {
  const existingPromise = inFlightEnsureAccount.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const run = ensureUserAccountInternal(user).finally(() => {
    inFlightEnsureAccount.delete(user.uid);
  });
  inFlightEnsureAccount.set(user.uid, run);
  return run;
}

async function ensureUserAccountInternal(user: User): Promise<UserAccountDoc> {
  if (!user.emailVerified) {
    throw new Error('Akun Google Anda belum terverifikasi emailnya.');
  }

  const path = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const safeEmail = sanitizeText(user.email, 200, 'pengguna@google.com');
  const safeName = sanitizeText(
    user.displayName,
    120,
    safeEmail.split('@')[0] || 'Pengguna HSN'
  );
  const safePhoto = sanitizeText(user.photoURL, 500, '');
  const isBootAdmin = isBootstrappedAdminEmail(safeEmail) && user.emailVerified;

  try {
    const snap = await getDoc(userRef);

    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        email: safeEmail,
        displayName: safeName,
        role: isBootAdmin ? 'admin' : 'user',
        accountStatus: isBootAdmin ? 'active' : 'inactive',
        planId: isBootAdmin ? 'studio' : 'none',
        allowedFeatures: isBootAdmin ? [...ALL_FEATURE_KEYS] : [],
        requestedFeatures: isBootAdmin ? [...ALL_FEATURE_KEYS] : [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safePhoto) {
        payload.photoURL = safePhoto;
      }
      if (isBootAdmin) {
        payload.activatedAt = serverTimestamp();
        payload.activatedBy = safeEmail;
      }

      await setDoc(userRef, payload);
      const created = await getDoc(userRef);
      return created.data() as UserAccountDoc;
    }

    const data = snap.data() as UserAccountDoc;

    const currentFeatures = Array.isArray(data.allowedFeatures) ? data.allowedFeatures : [];

    // Ensure bootstrapped admin email always keeps full admin access
    if (
      isBootAdmin &&
      (data.role !== 'admin' ||
        data.accountStatus !== 'active' ||
        currentFeatures.length < ALL_FEATURE_KEYS.length)
    ) {
      await updateDoc(userRef, {
        role: 'admin',
        accountStatus: 'active',
        planId: 'studio',
        allowedFeatures: [...ALL_FEATURE_KEYS],
        requestedFeatures: [...ALL_FEATURE_KEYS],
        activatedAt: serverTimestamp(),
        activatedBy: safeEmail,
        updatedAt: serverTimestamp(),
      });
      const updated = await getDoc(userRef);
      return updated.data() as UserAccountDoc;
    }

    // Keep existing active free-tier users synced to FREE_PLAN_FEATURES
    if (
      data.role === 'user' &&
      data.accountStatus === 'active' &&
      data.planId === 'free' &&
      (!FREE_PLAN_FEATURES.every((f) => currentFeatures.includes(f)) ||
        currentFeatures.length !== FREE_PLAN_FEATURES.length)
    ) {
      await updateDoc(userRef, {
        accountStatus: 'active',
        planId: 'free',
        allowedFeatures: [...FREE_PLAN_FEATURES],
        requestedFeatures: [...FREE_PLAN_FEATURES],
        updatedAt: serverTimestamp(),
      });
      const synced = await getDoc(userRef);
      return synced.data() as UserAccountDoc;
    }

    // Sync profile display name/photo only if changed
    const updates: Record<string, unknown> = {};
    if (safeName && data.displayName !== safeName) {
      updates.displayName = safeName;
    }
    if (safePhoto && data.photoURL !== safePhoto) {
      updates.photoURL = safePhoto;
    }
    if (Object.keys(updates).length > 0) {
      updates.updatedAt = serverTimestamp();
      await updateDoc(userRef, updates);
      const refreshed = await getDoc(userRef);
      return refreshed.data() as UserAccountDoc;
    }

    return data;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function activateFreeAdPlan(user: User): Promise<UserAccountDoc> {
  const path = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  try {
    const current = await ensureUserAccount(user);

    // Do not downgrade admin or active paid users
    if (
      current.role === 'admin' ||
      (current.accountStatus === 'active' &&
        current.planId !== 'none' &&
        current.planId !== 'free')
    ) {
      return current;
    }

    if (current.accountStatus === 'suspended') {
      throw new Error('Akun Anda sedang ditangguhkan oleh admin.');
    }

    const existingFeatures = Array.isArray(current.allowedFeatures) ? current.allowedFeatures : [];
    const alreadySyncedFree =
      current.accountStatus === 'active' &&
      current.planId === 'free' &&
      existingFeatures.length === FREE_PLAN_FEATURES.length &&
      FREE_PLAN_FEATURES.every((f) => existingFeatures.includes(f));

    if (alreadySyncedFree) {
      return current;
    }

    await updateDoc(userRef, {
      accountStatus: 'active',
      planId: 'free',
      allowedFeatures: [...FREE_PLAN_FEATURES],
      requestedFeatures: [...FREE_PLAN_FEATURES],
      updatedAt: serverTimestamp(),
    });

    const refreshed = await getDoc(userRef);
    return refreshed.data() as UserAccountDoc;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('ditangguhkan') || error.message.includes('terverifikasi'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface PaymentSubmissionResult {
  requestId: string;
  emailDelivered: boolean;
  emailProvider?: string;
  emailReason?: string;
}

export async function submitActivationPaymentRequest(params: {
  user: User;
  currentStatus: AccountStatus;
  planId: PaidPlanId;
  requestedFeatures: WorkspaceMode[];
  payerName: string;
  paymentRef: string;
  note: string;
  proofImageDataUrl: string;
  isUpgrade?: boolean;
}): Promise<PaymentSubmissionResult> {
  const {
    user,
    currentStatus,
    planId,
    requestedFeatures,
    payerName,
    paymentRef,
    note,
    proofImageDataUrl,
    isUpgrade,
  } = params;
  const plan = PRICING_PLANS.find((p) => p.id === planId);
  if (!plan) {
    throw new Error('Paket tidak valid.');
  }

  const sanitizedFeatures = sanitizeFeatureList(
    requestedFeatures.length > 0 ? requestedFeatures : plan.features
  );
  if (sanitizedFeatures.length === 0) {
    throw new Error('Pilih minimal satu fitur untuk diaktivasi.');
  }

  const cleanProof = proofImageDataUrl.trim();
  if (
    !cleanProof ||
    cleanProof.length > 290000 ||
    !/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(cleanProof)
  ) {
    throw new Error('Unggah foto atau screenshot bukti transfer QRIS yang valid terlebih dahulu.');
  }

  await ensureUserAccount(user);

  const activePromo = await fetchPromoConfig();
  const discountedPrice = getDiscountedPlanPrice(plan.priceIdr, activePromo);
  const finalAmountIdr = discountedPrice.finalPriceIdr;

  const requestId = makeFirestoreSafeId('req');
  const notificationId = makeFirestoreSafeId('notif');
  const safeEmail = sanitizeText(user.email, 200);
  const safeUserName = sanitizeText(
    user.displayName,
    120,
    safeEmail.split('@')[0] || 'Pengguna HSN'
  );
  const safePayerName = sanitizeText(payerName, 120, safeUserName);
  const safePaymentRef = sanitizeText(paymentRef, 120, '');
  const safeNote = sanitizeText(note, 500, '');
  const upgradeFlag = Boolean(isUpgrade ?? currentStatus === 'active');

  const batch = writeBatch(db);

  const reqRef = doc(db, 'activationRequests', requestId);
  batch.set(reqRef, {
    id: requestId,
    userId: user.uid,
    userEmail: safeEmail,
    userName: safeUserName,
    planId: plan.id,
    planName: plan.name,
    amountIdr: finalAmountIdr,
    requestedFeatures: sanitizedFeatures,
    payerName: safePayerName,
    paymentRef: safePaymentRef,
    note: safeNote,
    qrisMerchant: QRIS_MERCHANT,
    proofImageDataUrl: cleanProof,
    isUpgrade: upgradeFlag,
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const notifRef = doc(db, 'adminNotifications', notificationId);
  batch.set(notifRef, {
    id: notificationId,
    type: 'new_payment_request',
    requestId,
    userId: user.uid,
    userEmail: safeEmail,
    userName: safeUserName,
    planId: plan.id,
    planName: plan.name,
    amountIdr: finalAmountIdr,
    requestedFeatures: sanitizedFeatures,
    isUpgrade: upgradeFlag,
    targetAdminEmail: ADMIN_EMAIL,
    read: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const userRef = doc(db, 'users', user.uid);
  if (currentStatus === 'active') {
    // Keep existing active access while awaiting upgrade approval
    batch.update(userRef, {
      requestedFeatures: sanitizedFeatures,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(userRef, {
      accountStatus: 'pending',
      planId: plan.id,
      requestedFeatures: sanitizedFeatures,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `activationRequests/${requestId}`);
  }

  let emailDelivered = false;
  let emailProvider: string | undefined;
  let emailReason: string | undefined;

  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/notify-admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        requestId,
        planName: plan.name,
        amountIdr: finalAmountIdr,
        payerName: safePayerName,
        paymentRef: safePaymentRef,
        note: safeNote,
        requestedFeatures: sanitizedFeatures,
        proofImageDataUrl: cleanProof,
        isUpgrade: upgradeFlag,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        delivered?: boolean;
        provider?: string;
        reason?: string;
      };
      emailDelivered = Boolean(data.delivered);
      emailProvider = data.provider;
      emailReason = data.reason;
    }
  } catch {
    // Keep payment request valid even if email endpoint is offline
  }

  return { requestId, emailDelivered, emailProvider, emailReason };
}

export async function adminApproveAndActivateUser(params: {
  adminEmail: string;
  targetUid: string;
  planId: PlanId;
  allowedFeatures: WorkspaceMode[];
  requestId?: string;
  adminNote?: string;
  relatedNotificationIds?: string[];
}): Promise<void> {
  const {
    adminEmail,
    targetUid,
    planId,
    allowedFeatures,
    requestId,
    adminNote,
    relatedNotificationIds = [],
  } = params;

  const cleanFeatures = sanitizeFeatureList(allowedFeatures);
  if (cleanFeatures.length === 0) {
    throw new Error('Pilih minimal satu fitur yang akan diaktifkan untuk user.');
  }

  const batch = writeBatch(db);
  const userRef = doc(db, 'users', targetUid);

  batch.update(userRef, {
    accountStatus: 'active',
    planId: planId === 'none' ? 'starter' : planId,
    allowedFeatures: cleanFeatures,
    activatedAt: serverTimestamp(),
    activatedBy: sanitizeText(adminEmail, 200, ADMIN_EMAIL),
    updatedAt: serverTimestamp(),
  });

  if (requestId) {
    const reqRef = doc(db, 'activationRequests', requestId);
    batch.update(reqRef, {
      status: 'approved',
      adminNote: sanitizeText(adminNote, 500, 'Akun diaktivasi oleh admin'),
      reviewedBy: sanitizeText(adminEmail, 200, ADMIN_EMAIL),
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const notifId of relatedNotificationIds) {
    const notifRef = doc(db, 'adminNotifications', notifId);
    batch.update(notifRef, {
      read: true,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUid}`);
  }
}

export async function adminRejectActivationRequest(params: {
  adminEmail: string;
  requestId: string;
  targetUid: string;
  targetCurrentStatus: AccountStatus;
  adminNote: string;
  relatedNotificationIds?: string[];
}): Promise<void> {
  const {
    adminEmail,
    requestId,
    targetUid,
    targetCurrentStatus,
    adminNote,
    relatedNotificationIds = [],
  } = params;

  const batch = writeBatch(db);
  const reqRef = doc(db, 'activationRequests', requestId);

  batch.update(reqRef, {
    status: 'rejected',
    adminNote: sanitizeText(adminNote, 500, 'Bukti pembayaran belum sesuai / ditolak admin.'),
    reviewedBy: sanitizeText(adminEmail, 200, ADMIN_EMAIL),
    reviewedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (targetCurrentStatus === 'pending') {
    const userRef = doc(db, 'users', targetUid);
    batch.update(userRef, {
      accountStatus: 'inactive',
      updatedAt: serverTimestamp(),
    });
  }

  for (const notifId of relatedNotificationIds) {
    const notifRef = doc(db, 'adminNotifications', notifId);
    batch.update(notifRef, {
      read: true,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `activationRequests/${requestId}`);
  }
}

export async function adminUpdateUserAccess(params: {
  adminEmail: string;
  targetUid: string;
  accountStatus: AccountStatus;
  planId: PlanId;
  allowedFeatures: WorkspaceMode[];
}): Promise<void> {
  const { adminEmail, targetUid, accountStatus, planId, allowedFeatures } = params;
  const cleanFeatures = sanitizeFeatureList(allowedFeatures);

  const payload: Record<string, unknown> = {
    accountStatus,
    planId,
    allowedFeatures: cleanFeatures,
    updatedAt: serverTimestamp(),
  };

  if (accountStatus === 'active') {
    payload.activatedAt = serverTimestamp();
    payload.activatedBy = sanitizeText(adminEmail, 200, ADMIN_EMAIL);
  }

  try {
    await updateDoc(doc(db, 'users', targetUid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUid}`);
  }
}

export async function markAdminNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'adminNotifications', notificationId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `adminNotifications/${notificationId}`);
  }
}

export async function markAllAdminNotificationsRead(notificationIds: string[]): Promise<void> {
  if (notificationIds.length === 0) return;
  const batch = writeBatch(db);
  for (const id of notificationIds) {
    batch.update(doc(db, 'adminNotifications', id), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'adminNotifications');
  }
}

function normalizePromoDoc(raw: Record<string, unknown> | undefined): PromoConfig {
  if (!raw) return { ...DEFAULT_PROMO_CONFIG };
  const discountType = raw.discountType === 'fixed' ? 'fixed' : 'percent';
  const rawVal = typeof raw.discountValue === 'number' && Number.isFinite(raw.discountValue) ? raw.discountValue : 0;
  const discountValue =
    discountType === 'percent'
      ? Math.max(0, Math.min(90, Math.round(rawVal)))
      : Math.max(0, Math.min(90000, Math.round(rawVal)));
  const expiresAtMs =
    typeof raw.expiresAtMs === 'number' && Number.isFinite(raw.expiresAtMs) && raw.expiresAtMs > 0
      ? Math.round(raw.expiresAtMs)
      : null;

  return {
    enabled: Boolean(raw.enabled),
    title: sanitizeText(typeof raw.title === 'string' ? raw.title : '', 120, DEFAULT_PROMO_CONFIG.title),
    discountType,
    discountValue,
    expiresAtMs,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
  };
}

export async function fetchPromoConfig(): Promise<PromoConfig> {
  try {
    const snap = await getDoc(doc(db, 'appConfig', 'promo'));
    if (!snap.exists()) return { ...DEFAULT_PROMO_CONFIG };
    return normalizePromoDoc(snap.data() as Record<string, unknown>);
  } catch {
    return { ...DEFAULT_PROMO_CONFIG };
  }
}

export function subscribePromoConfig(
  onChange: (promo: PromoConfig) => void
): () => void {
  const promoRef = doc(db, 'appConfig', 'promo');
  return onSnapshot(
    promoRef,
    (snap) => {
      if (!snap.exists()) {
        onChange({ ...DEFAULT_PROMO_CONFIG });
      } else {
        onChange(normalizePromoDoc(snap.data() as Record<string, unknown>));
      }
    },
    () => {
      onChange({ ...DEFAULT_PROMO_CONFIG });
    }
  );
}

export async function savePromoConfig(params: {
  adminEmail: string;
  config: PromoConfig;
}): Promise<void> {
  const { adminEmail, config } = params;
  const discountType = config.discountType === 'fixed' ? 'fixed' : 'percent';
  const discountValue =
    discountType === 'percent'
      ? Math.max(0, Math.min(90, Math.round(config.discountValue)))
      : Math.max(0, Math.min(90000, Math.round(config.discountValue)));

  const payload = {
    enabled: Boolean(config.enabled),
    title: sanitizeText(config.title, 120, DEFAULT_PROMO_CONFIG.title),
    discountType,
    discountValue,
    expiresAtMs:
      config.expiresAtMs && Number.isFinite(config.expiresAtMs) && config.expiresAtMs > 0
        ? Math.round(config.expiresAtMs)
        : null,
    updatedAt: serverTimestamp(),
    updatedBy: sanitizeText(adminEmail, 200, ADMIN_EMAIL),
  };

  try {
    await setDoc(doc(db, 'appConfig', 'promo'), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'appConfig/promo');
  }
}

