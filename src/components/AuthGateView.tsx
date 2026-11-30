import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Bot,
  Briefcase,
  Building2,
  Check,
  Compass,
  ExternalLink,
  Info,
  KeyRound,
  Lock,
  ShieldCheck,
  Store,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  BusinessIdVerificationResult,
  BusinessPresenceMode,
  SecurityChallengePrompt,
  StarterOccupationType,
} from '../types';
import {
  fetchSecurityChallenge,
  verifyBusinessRegistrationId,
} from '../services/accountService';
import { OWNER_ADMIN_EMAIL, parseAgeYears } from '../utils/rbacLogic';
import { GoogleSignInButton } from './GoogleSignInButton';
import { VisualCaptchaChallenge } from './VisualCaptchaChallenge';

export type PublicRegisterPayload = {
  accountCategory: 'business_owner' | 'worker';
  email: string;
  displayName: string;
  password: string;
  whatsapp: string;
  dateOfBirth: string;
  nationality: string;
  businessNote?: string;
  businessType?: string;
  businessDescription?: string;
  hasPhysicalStore?: boolean;
  businessPresenceMode?: BusinessPresenceMode;
  storeLocation?: string;
  operatingHoursNote?: string;
  onlineStoreUrl?: string;
  businessRegistrationId?: string;
  businessIdVerificationToken?: string;
  supplierProof?: string;
  fulfillmentPlan?: string;
  starterOccupation?: StarterOccupationType;
  starterProductCategory?: string;
  expectedBusinessModel?: string;
  productOrServiceOrigin?: string;
  primarySalesChannel?: string;
  guardianOrSupervisorContact?: string;
  targetStoreId?: string;
  boundInviteCode?: string;
  jobRole?: string;
  employerOwnerName?: string;
  captchaToken: string;
  captchaAnswer: string;
  secondCaptchaToken: string;
  secondCaptchaAnswer: string;
  honeypot?: string;
  formFillDurationMs?: number;
};

interface AuthGateViewProps {
  isSigningInGoogle: boolean;
  authError: string;
  onGoogleSignIn: () => Promise<void>;
  onEmailPasswordLogin: (email: string, password: string) => Promise<void>;
  onRegisterPublicUser: (input: PublicRegisterPayload) => Promise<void>;
  onExploreDemo: () => Promise<void>;
}

export function AuthGateView({
  isSigningInGoogle,
  authError,
  onGoogleSignIn,
  onEmailPasswordLogin,
  onRegisterPublicUser,
  onExploreDemo,
}: AuthGateViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [accountCategory, setAccountCategory] = useState<'business_owner' | 'worker'>(
    'business_owner'
  );

  // Shared auth & personal KYC fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('1996-05-15');
  const [nationality, setNationality] = useState('Indonesia');

  // Business Owner KYC (4-tier: physical | online_digital | physical_and_digital | freelance_student)
  const [businessType, setBusinessType] = useState('');
  const [businessDescription, setBusinessDescription] = useState('');
  const [businessPresenceMode, setBusinessPresenceMode] =
    useState<BusinessPresenceMode>('physical');
  const [tooltipPinned, setTooltipPinned] = useState(false);
  const [tooltipHovered, setTooltipHovered] = useState(false);
  const showBusinessTypeTooltip = tooltipPinned || tooltipHovered;
  const [storeLocation, setStoreLocation] = useState('');
  const [operatingHoursNote, setOperatingHoursNote] = useState('');
  const [onlineStoreUrl, setOnlineStoreUrl] = useState('');
  const [businessRegistrationId, setBusinessRegistrationId] = useState('');
  const [govVerification, setGovVerification] =
    useState<BusinessIdVerificationResult | null>(null);
  const [verifyingGovId, setVerifyingGovId] = useState(false);
  const [govVerifyError, setGovVerifyError] = useState('');
  const [supplierProof, setSupplierProof] = useState('');
  const [fulfillmentPlan, setFulfillmentPlan] = useState('');
  const [starterOccupation, setStarterOccupation] =
    useState<StarterOccupationType>('student');
  const [starterProductCategory, setStarterProductCategory] = useState('');
  const [expectedBusinessModel, setExpectedBusinessModel] = useState('');
  const [productOrServiceOrigin, setProductOrServiceOrigin] = useState('');
  const [primarySalesChannel, setPrimarySalesChannel] = useState('');
  const [guardianOrSupervisorContact, setGuardianOrSupervisorContact] = useState('');

  // Worker KYC + binding code
  const [targetStoreId, setTargetStoreId] = useState('');
  const [boundInviteCode, setBoundInviteCode] = useState('');
  const [employerOwnerName, setEmployerOwnerName] = useState('');
  const [jobRole, setJobRole] = useState('');

  // Human CAPTCHA Stage 1 (Math Image) + Stage 2 Verification Modal (Code Image) + anti-bot timing + honeypot
  const [challenge, setChallenge] = useState<SecurityChallengePrompt | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);

  const [secondCaptchaOpen, setSecondCaptchaOpen] = useState(false);
  const [secondChallenge, setSecondChallenge] = useState<SecurityChallengePrompt | null>(null);
  const [secondCaptchaAnswer, setSecondCaptchaAnswer] = useState('');
  const [secondCaptchaLoading, setSecondCaptchaLoading] = useState(false);
  const [secondModalError, setSecondModalError] = useState('');

  const [honeypot, setHoneypot] = useState('');
  const formOpenedAtRef = useRef<number>(Date.now());

  const [submitting, setSubmitting] = useState(false);
  const [exploringDemo, setExploringDemo] = useState(false);
  const [localError, setLocalError] = useState('');

  const loadCaptchaChallenge = useCallback(async () => {
    setCaptchaLoading(true);
    try {
      const next = await fetchSecurityChallenge('math');
      setChallenge(next);
      setCaptchaAnswer('');
    } catch {
      setChallenge(null);
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  const loadSecondCaptchaChallenge = useCallback(async () => {
    setSecondCaptchaLoading(true);
    setSecondModalError('');
    try {
      const next = await fetchSecurityChallenge('code');
      setSecondChallenge(next);
      setSecondCaptchaAnswer('');
    } catch {
      setSecondChallenge(null);
      setSecondModalError('Unable to load 2nd visual verification image. Click refresh to retry.');
    } finally {
      setSecondCaptchaLoading(false);
    }
  }, []);

  const handleVerifyBusinessId = useCallback(async () => {
    const trimmed = businessRegistrationId.trim();
    if (!trimmed) {
      setGovVerifyError(
        'Enter your 13-digit OSS NIB, SIUP, NPWP, or AHU number first before verifying.'
      );
      setGovVerification(null);
      return;
    }
    setVerifyingGovId(true);
    setGovVerifyError('');
    try {
      const result = await verifyBusinessRegistrationId({
        businessRegistrationId: trimmed,
        businessName: displayName.trim() || businessType.trim() || undefined,
        businessType: businessType.trim() || undefined,
      });
      setGovVerification(result);
    } catch (err) {
      setGovVerifyError(
        err instanceof Error ? err.message : 'Unable to verify Business ID right now.'
      );
      setGovVerification(null);
    } finally {
      setVerifyingGovId(false);
    }
  }, [businessRegistrationId, businessType, displayName]);

  useEffect(() => {
    if (mode === 'register') {
      formOpenedAtRef.current = Date.now();
      setSecondCaptchaOpen(false);
      void loadCaptchaChallenge();
    }
  }, [mode, loadCaptchaChallenge]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError('');
    if (mode === 'login') {
      setSubmitting(true);
      try {
        await onEmailPasswordLogin(email, password);
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : 'Authentication failed.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const requiresMandatoryGovId =
      accountCategory === 'business_owner' &&
      (businessPresenceMode === 'physical' ||
        businessPresenceMode === 'physical_and_digital');
    if (
      requiresMandatoryGovId &&
      (!govVerification?.formatValid || !govVerification?.verificationToken)
    ) {
      setLocalError(
        'Mandatory step: Click "Verify Gov ID" next to your NIB / SIUP to validate against official government portals (oss.go.id / ahu.go.id) before continuing.'
      );
      return;
    }

    if (!challenge?.challengeToken) {
      setLocalError('Step 1 visual security check could not be loaded. Click refresh and try again.');
      return;
    }
    if (!captchaAnswer.trim()) {
      setLocalError('Please solve the Step 1 visual CAPTCHA image before continuing to Step 2.');
      return;
    }

    // Open Step 2 of 2 Independent Anti-Bot Image Verification Modal
    setSecondCaptchaOpen(true);
    void loadSecondCaptchaChallenge();
  };

  const handleConfirmSecondVerification = async (e: FormEvent) => {
    e.preventDefault();
    setSecondModalError('');
    if (!challenge?.challengeToken) {
      setSecondCaptchaOpen(false);
      setLocalError('Step 1 security image expired. Please solve a fresh Step 1 check.');
      void loadCaptchaChallenge();
      return;
    }
    if (!secondChallenge?.challengeToken) {
      setSecondModalError('Step 2 verification image not loaded yet. Click New Image to retry.');
      return;
    }
    if (!secondCaptchaAnswer.trim()) {
      setSecondModalError('Enter the 6-character code shown in the security image.');
      return;
    }

    setSubmitting(true);
    setLocalError('');
    try {
      const elapsedMs = Math.max(0, Date.now() - formOpenedAtRef.current);
      const isBiz = accountCategory === 'business_owner';
      const isPhysical = isBiz && businessPresenceMode === 'physical';
      const isOnline = isBiz && businessPresenceMode === 'online_digital';
      const isHybrid = isBiz && businessPresenceMode === 'physical_and_digital';
      const isFreelance = isBiz && businessPresenceMode === 'freelance_student';
      const hasPhysicalLocation = isPhysical || isHybrid;
      const hasDigitalPresence = isOnline || isHybrid || isFreelance;

      await onRegisterPublicUser({
        accountCategory,
        displayName: displayName.trim(),
        email: email.trim(),
        password,
        whatsapp: whatsapp.trim(),
        dateOfBirth,
        nationality: nationality.trim(),
        businessType: isBiz ? businessType.trim() : undefined,
        businessDescription: isBiz ? businessDescription.trim() : undefined,
        hasPhysicalStore: isBiz ? hasPhysicalLocation : undefined,
        businessPresenceMode: isBiz ? businessPresenceMode : undefined,
        storeLocation: hasPhysicalLocation ? storeLocation.trim() : undefined,
        operatingHoursNote:
          hasPhysicalLocation && operatingHoursNote.trim()
            ? operatingHoursNote.trim()
            : undefined,
        onlineStoreUrl:
          hasDigitalPresence && onlineStoreUrl.trim()
            ? onlineStoreUrl.trim()
            : undefined,
        businessRegistrationId:
          isBiz && businessRegistrationId.trim()
            ? businessRegistrationId.trim()
            : undefined,
        businessIdVerificationToken:
          isBiz && govVerification?.formatValid && govVerification?.verificationToken
            ? govVerification.verificationToken
            : undefined,
        supplierProof: isOnline ? supplierProof.trim() : undefined,
        fulfillmentPlan:
          isOnline || isHybrid || isFreelance ? fulfillmentPlan.trim() : undefined,
        starterOccupation: isFreelance ? starterOccupation : undefined,
        starterProductCategory: isFreelance ? starterProductCategory.trim() : undefined,
        expectedBusinessModel: isFreelance ? expectedBusinessModel.trim() : undefined,
        productOrServiceOrigin: isFreelance
          ? productOrServiceOrigin.trim()
          : undefined,
        primarySalesChannel: isFreelance
          ? primarySalesChannel.trim()
          : undefined,
        guardianOrSupervisorContact:
          isFreelance && guardianOrSupervisorContact.trim()
            ? guardianOrSupervisorContact.trim()
            : undefined,
        targetStoreId:
          accountCategory === 'worker' ? targetStoreId.trim().toLowerCase() : undefined,
        boundInviteCode:
          accountCategory === 'worker' ? boundInviteCode.trim().toUpperCase() : undefined,
        employerOwnerName:
          accountCategory === 'worker' ? employerOwnerName.trim() : undefined,
        jobRole: accountCategory === 'worker' ? jobRole.trim() : undefined,
        businessNote:
          accountCategory === 'worker'
            ? `${jobRole.trim()} @ ${targetStoreId.trim().toLowerCase()}`
            : businessType.trim(),
        captchaToken: challenge.challengeToken,
        captchaAnswer: captchaAnswer.trim(),
        secondCaptchaToken: secondChallenge.challengeToken,
        secondCaptchaAnswer: secondCaptchaAnswer.trim(),
        honeypot,
        formFillDurationMs: elapsedMs,
      });
      setSecondCaptchaOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Account registration failed.';
      setSecondCaptchaOpen(false);
      setLocalError(message);
      void loadCaptchaChallenge();
    } finally {
      setSubmitting(false);
    }
  };

  const handleExploreDemoClick = async () => {
    setLocalError('');
    setExploringDemo(true);
    try {
      await onExploreDemo();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to start Explore Demo workspace.'
      );
    } finally {
      setExploringDemo(false);
    }
  };

  const displayedError = localError || authError;
  const computedAge = parseAgeYears(dateOfBirth);
  const isFreelanceStarter =
    accountCategory === 'business_owner' &&
    businessPresenceMode === 'freelance_student';
  const requiresGuardianContact =
    isFreelanceStarter && computedAge !== null && computedAge < 17;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Primary Login / Two-Role KYC Registration */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                TSNChatbot Multi-Tenant Workspace
              </h1>
              <p className="text-xs text-slate-500">
                Isolated per-business store bots · KYC onboarding &amp; bound worker security
              </p>
            </div>
          </div>

          {/* Google Sign-In Primary Entry */}
          <div className="space-y-2.5">
            <div className="w-full [&>button]:w-full [&>button]:justify-center [&>button]:py-2.5">
              <GoogleSignInButton
                onClick={() => {
                  setLocalError('');
                  void onGoogleSignIn();
                }}
                disabled={isSigningInGoogle || submitting}
                label={isSigningInGoogle ? 'Verifying Google account...' : 'Continue with Google'}
              />
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Verified <span className="font-mono text-slate-700">{OWNER_ADMIN_EMAIL}</span> unlocks Platform Owner Governance. New non-owner accounts start with <strong>0 store bots</strong> until bound via a Business Owner code or approved for a store.
            </p>
          </div>

          {/* Instant Explore Demo Sandbox Entry */}
          <div className="p-3.5 rounded-lg border border-indigo-200 bg-indigo-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900">
                Preview Workspace Without Verification
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                Auto-provisions temporary Business Owner &amp; Store Staff accounts with a sample Store Bot — no NIB or email OTP required.
              </p>
            </div>
            <button
              type="button"
              data-testid="explore-demo-btn"
              onClick={() => void handleExploreDemoClick()}
              disabled={exploringDemo || submitting || isSigningInGoogle}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-white border border-indigo-200 hover:bg-indigo-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {exploringDemo ? 'Launching Demo...' : 'Explore Demo'}
            </button>
          </div>

          <div className="relative">
            <div className="absolute inset-0 flex items-center" aria-hidden="true">
              <div className="w-full border-t border-slate-200" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-white px-3 text-slate-400 font-medium">
                or use verified email &amp; password
              </span>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 border border-slate-200 rounded-lg p-1 bg-slate-50">
            <button
              type="button"
              data-testid="auth-mode-login"
              onClick={() => {
                setMode('login');
                setLocalError('');
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              data-testid="auth-mode-register"
              onClick={() => {
                setMode('register');
                setLocalError('');
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Register Business / Worker
            </button>
          </div>

          {displayedError && (
            <div
              role="alert"
              className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5 leading-relaxed"
            >
              {displayedError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Two-Role Selector */}
            {mode === 'register' && (
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-800">
                  Register As:
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    data-testid="register-role-business-owner"
                    onClick={() => setAccountCategory('business_owner')}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      accountCategory === 'business_owner'
                        ? 'border-indigo-600 bg-indigo-50/70'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Building2
                        className={`w-4 h-4 ${
                          accountCategory === 'business_owner'
                            ? 'text-indigo-600'
                            : 'text-slate-500'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-semibold text-slate-900">
                        Business Owner
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Own up to 5 isolated bots, bind max 3 workers per store, certify payment QR.
                    </p>
                  </button>

                  <button
                    type="button"
                    data-testid="register-role-worker"
                    onClick={() => setAccountCategory('worker')}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      accountCategory === 'worker'
                        ? 'border-emerald-600 bg-emerald-50/70'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Briefcase
                        className={`w-4 h-4 ${
                          accountCategory === 'worker' ? 'text-emerald-600' : 'text-slate-500'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-semibold text-slate-900">
                        Worker / Store Staff
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Requires Store ID + Owner Binding Code (POS, Simulator &amp; Tracking only).
                    </p>
                  </button>
                </div>
              </div>
            )}

            {/* Shared Personal KYC Fields (Register) */}
            {mode === 'register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="auth-display-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Full Legal Name *
                  </label>
                  <input
                    id="auth-display-name"
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g., Siti Rahma"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="auth-whatsapp"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Mobile Phone / WhatsApp *
                  </label>
                  <input
                    id="auth-whatsapp"
                    type="tel"
                    required
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    placeholder="+62 812-3456-7890"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className={mode === 'login' ? 'sm:col-span-2' : ''}>
                <label
                  htmlFor="auth-email"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Email Address *
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={mode === 'login' ? 'you@store.id' : 'owner@yourbusiness.id'}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className={mode === 'login' ? 'sm:col-span-2' : ''}>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Password {mode === 'register' && <span className="text-slate-400">(8+ chars)</span>} *
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {mode === 'register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="auth-dob"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    {isFreelanceStarter
                      ? 'Date of Birth (13+ Eligible · No NIB Required) *'
                      : 'Date of Birth (17+ Required) *'}
                  </label>
                  <input
                    id="auth-dob"
                    type="date"
                    required
                    value={dateOfBirth}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="auth-nationality"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Nationality *
                  </label>
                  <input
                    id="auth-nationality"
                    type="text"
                    required
                    value={nationality}
                    onChange={(e) => setNationality(e.target.value)}
                    placeholder="e.g., Indonesia"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            )}

            {/* BUSINESS OWNER KYC SECTION */}
            {mode === 'register' && accountCategory === 'business_owner' && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3.5">
                <p className="text-xs font-semibold text-slate-900">
                  Business Legitimacy &amp; Store Details
                </p>

                <div>
                  <label
                    htmlFor="biz-type"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Business Category / Industry *
                  </label>
                  <input
                    id="biz-type"
                    type="text"
                    required
                    value={businessType}
                    onChange={(e) => setBusinessType(e.target.value)}
                    placeholder="e.g., Smartphone Retail, Specialty Coffee, Gaming Top-Up"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="biz-description"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Business Description (15+ chars) *
                  </label>
                  <textarea
                    id="biz-description"
                    rows={2}
                    required
                    minLength={15}
                    value={businessDescription}
                    onChange={(e) => setBusinessDescription(e.target.value)}
                    placeholder="Describe your products, daily operations, and how Discord orders are fulfilled..."
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>

                {/* 4-Tier Business Type / Operating Model Selector + Info-Tip Tooltip */}
                <div className="space-y-2">
                  <div
                    className="relative flex items-center justify-between gap-2"
                    onMouseLeave={() => setTooltipHovered(false)}
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <span className="block text-xs font-medium text-slate-700">
                        Business Type / Operating Model *
                      </span>
                      <button
                        type="button"
                        data-testid="business-type-info-btn"
                        aria-label="Explain differences between Business Types"
                        aria-expanded={showBusinessTypeTooltip}
                        aria-describedby="business-type-tooltip-content"
                        onMouseEnter={() => setTooltipHovered(true)}
                        onClick={() => {
                          if (tooltipPinned) {
                            setTooltipPinned(false);
                            setTooltipHovered(false);
                          } else {
                            setTooltipPinned(true);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setTooltipPinned(false);
                            setTooltipHovered(false);
                          }
                        }}
                        className="p-1 text-indigo-600 hover:text-indigo-800 rounded hover:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 cursor-pointer"
                      >
                        <Info className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {showBusinessTypeTooltip && (
                      <div
                        id="business-type-tooltip-content"
                        role="tooltip"
                        data-testid="business-type-tooltip"
                        className="absolute left-0 right-0 sm:right-auto sm:w-96 top-full mt-1.5 z-30 p-3.5 rounded-xl bg-slate-900 text-slate-100 text-[11px] shadow-lg space-y-2 leading-relaxed"
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-slate-700 pb-1.5">
                          <span className="font-semibold text-white">
                            Business Type Requirements Guide
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setTooltipPinned(false);
                              setTooltipHovered(false);
                            }}
                            className="text-[10px] text-slate-300 hover:text-white underline cursor-pointer"
                          >
                            Close
                          </button>
                        </div>
                        <p>
                          <strong className="text-white">Physical Storefront:</strong> Age 17+. Requires shop street address, store operating hours, and official NIB / SIUP / Business ID (verified against official .go.id format &amp; registries).
                        </p>
                        <p>
                          <strong className="text-white">Digital-Only:</strong> Age 17+. Requires official HTTPS store link, supplier proof, and fulfillment plan (NIB / SIUP / Business ID is optional).
                        </p>
                        <p>
                          <strong className="text-white">Both (Physical + Digital):</strong> Age 17+. Requires street address, store hours, official NIB / SIUP / Business ID, HTTPS online store link, and fulfillment plan.
                        </p>
                        <p>
                          <strong className="text-white">Freelance / Student:</strong> Age 13+ (guardian contact if under 17). No NIB/NPWP required — asks Primary Occupation, Product Category, and Expected Business Model instead.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      data-testid="presence-mode-physical"
                      onClick={() => setBusinessPresenceMode('physical')}
                      className={`py-2 px-3 text-left text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                        businessPresenceMode === 'physical'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span className="block font-semibold">Physical Storefront</span>
                      <span
                        className={`block text-[10px] mt-0.5 ${
                          businessPresenceMode === 'physical'
                            ? 'text-indigo-100'
                            : 'text-slate-500'
                        }`}
                      >
                        Address, store hours &amp; NIB/SIUP required
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid="presence-mode-online"
                      onClick={() => setBusinessPresenceMode('online_digital')}
                      className={`py-2 px-3 text-left text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                        businessPresenceMode === 'online_digital'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span className="block font-semibold">Digital-Only</span>
                      <span
                        className={`block text-[10px] mt-0.5 ${
                          businessPresenceMode === 'online_digital'
                            ? 'text-indigo-100'
                            : 'text-slate-500'
                        }`}
                      >
                        HTTPS store link · NIB/SIUP optional
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid="presence-mode-both"
                      onClick={() => setBusinessPresenceMode('physical_and_digital')}
                      className={`py-2 px-3 text-left text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                        businessPresenceMode === 'physical_and_digital'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span className="block font-semibold">Both (Physical + Digital)</span>
                      <span
                        className={`block text-[10px] mt-0.5 ${
                          businessPresenceMode === 'physical_and_digital'
                            ? 'text-indigo-100'
                            : 'text-slate-500'
                        }`}
                      >
                        Walk-in hours, NIB/SIUP + online storefront
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid="presence-mode-freelance"
                      onClick={() => setBusinessPresenceMode('freelance_student')}
                      className={`py-2 px-3 text-left text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                        businessPresenceMode === 'freelance_student'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span className="block font-semibold">Freelance / Student</span>
                      <span
                        className={`block text-[10px] mt-0.5 ${
                          businessPresenceMode === 'freelance_student'
                            ? 'text-indigo-100'
                            : 'text-slate-500'
                        }`}
                      >
                        Age 13+ · No NIB/NPWP required
                      </span>
                    </button>
                  </div>
                </div>

                {(businessPresenceMode === 'physical' ||
                  businessPresenceMode === 'physical_and_digital') && (
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <div>
                      <label
                        htmlFor="biz-store-location"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Physical Store Business Address *
                      </label>
                      <input
                        id="biz-store-location"
                        type="text"
                        required
                        minLength={6}
                        value={storeLocation}
                        onChange={(e) => setStoreLocation(e.target.value)}
                        placeholder="e.g., Mangga Dua Mall Lt. 2 Blok B12, Jakarta Pusat"
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="biz-operating-hours"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Store Operating Hours *
                        </label>
                        <input
                          id="biz-operating-hours"
                          type="text"
                          required
                          minLength={5}
                          value={operatingHoursNote}
                          onChange={(e) => setOperatingHoursNote(e.target.value)}
                          placeholder="e.g., Mon–Sat 10:00–20:00 WIB"
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="biz-physical-nib"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          NIB / SIUP / Business ID *
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            id="biz-physical-nib"
                            type="text"
                            required
                            minLength={5}
                            maxLength={80}
                            value={businessRegistrationId}
                            onChange={(e) => {
                              setBusinessRegistrationId(e.target.value);
                              setGovVerification(null);
                              setGovVerifyError('');
                            }}
                            placeholder="e.g., NIB-9120301849102"
                            className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                          />
                          <button
                            type="button"
                            data-testid="verify-business-id-btn"
                            disabled={verifyingGovId || !businessRegistrationId.trim()}
                            onClick={() => void handleVerifyBusinessId()}
                            className="px-2.5 py-2 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 border border-indigo-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {verifyingGovId ? 'Checking...' : 'Verify Gov ID'}
                          </button>
                        </div>
                        {govVerification?.formatValid && govVerification?.verificationToken ? (
                          <p
                            data-testid="gov-id-verified-badge"
                            className="mt-1 text-[11px] font-medium text-emerald-700 flex items-center gap-1"
                          >
                            <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>Mandatory Gov ID Step Complete</span>
                          </p>
                        ) : (
                          <p
                            data-testid="mandatory-gov-id-hint"
                            className="mt-1 text-[11px] text-amber-800"
                          >
                            Mandatory: Click &quot;Verify Gov ID&quot; to validate via oss.go.id / ahu.go.id before registering.
                          </p>
                        )}
                      </div>
                    </div>

                    {(govVerifyError || govVerification) && (
                      <div
                        data-testid="gov-verification-panel"
                        className={`p-3 rounded-lg border text-[11px] space-y-2 ${
                          govVerifyError || govVerification?.status === 'invalid_format'
                            ? 'bg-rose-50 border-rose-200 text-rose-900'
                            : govVerification?.status === 'verified_official_source'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                              : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        {govVerifyError ? (
                          <p className="font-medium">{govVerifyError}</p>
                        ) : govVerification ? (
                          <>
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="font-semibold flex items-center gap-1.5">
                                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                {govVerification.status === 'verified_official_source'
                                  ? `Official Gov Source Match (${govVerification.documentType})`
                                  : govVerification.status === 'invalid_format'
                                    ? `Invalid Official Format (${govVerification.documentType})`
                                    : govVerification.status === 'live_lookup_unavailable'
                                      ? `Valid ${govVerification.documentType} Format · Manual Portal Check`
                                      : `Valid ${govVerification.documentType} Format · Gov Portal Check`}
                              </span>
                              <span className="font-mono text-[10px] opacity-80">
                                {govVerification.normalizedId}
                              </span>
                            </div>
                            <p className="leading-relaxed">{govVerification.summary}</p>
                            {govVerification.portalStatus && (
                              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-current/15">
                                <span className="font-semibold text-[10px] uppercase tracking-wider">
                                  Live Portal Probe:
                                </span>
                                <span
                                  data-testid="oss-portal-status"
                                  className={`px-2 py-0.5 rounded border text-[10px] font-mono ${
                                    govVerification.portalStatus.ossReachable
                                      ? 'bg-emerald-100/80 border-emerald-300 text-emerald-900'
                                      : 'bg-white/70 border-slate-300 text-slate-700'
                                  }`}
                                >
                                  oss.go.id:{' '}
                                  {govVerification.portalStatus.ossReachable
                                    ? 'Online'
                                    : 'Unavailable'}
                                </span>
                                <span
                                  data-testid="ahu-portal-status"
                                  className={`px-2 py-0.5 rounded border text-[10px] font-mono ${
                                    govVerification.portalStatus.ahuReachable
                                      ? 'bg-emerald-100/80 border-emerald-300 text-emerald-900'
                                      : 'bg-white/70 border-slate-300 text-slate-700'
                                  }`}
                                >
                                  ahu.go.id:{' '}
                                  {govVerification.portalStatus.ahuReachable
                                    ? 'Online'
                                    : 'Unavailable'}
                                </span>
                              </div>
                            )}
                            {govVerification.matchedGovernmentSources.length > 0 && (
                              <div className="space-y-1 pt-1 border-t border-current/15">
                                <p className="font-semibold text-[10px] uppercase tracking-wider">
                                  Matched Official .go.id Sources:
                                </p>
                                <ul className="space-y-1">
                                  {govVerification.matchedGovernmentSources.map((src) => (
                                    <li key={src.url}>
                                      <a
                                        href={src.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 underline font-medium hover:opacity-80 break-all"
                                      >
                                        <span>{src.title}</span>
                                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      </a>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            <div className="pt-1 border-t border-current/15 space-y-1">
                              <p className="font-semibold text-[10px] uppercase tracking-wider">
                                Official Government Verification Portals:
                              </p>
                              <div className="flex flex-wrap gap-2">
                                {govVerification.officialPortals.map((portal) => (
                                  <a
                                    key={portal.id}
                                    href={portal.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/80 border border-slate-200 text-slate-800 hover:bg-white text-[10px] font-medium"
                                  >
                                    <span>{portal.label}</span>
                                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                                  </a>
                                ))}
                              </div>
                            </div>
                          </>
                        ) : null}
                      </div>
                    )}

                    {businessPresenceMode === 'physical_and_digital' && (
                      <div className="space-y-3 pt-2 border-t border-slate-200/80">
                        <div>
                          <label
                            htmlFor="biz-hybrid-online-url"
                            className="block text-xs font-medium text-slate-700 mb-1"
                          >
                            Digital Storefront / Marketplace URL *
                          </label>
                          <input
                            id="biz-hybrid-online-url"
                            type="url"
                            required
                            value={onlineStoreUrl}
                            onChange={(e) => setOnlineStoreUrl(e.target.value)}
                            placeholder="https://tokopedia.com/your-store"
                            className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="biz-hybrid-fulfillment"
                            className="block text-xs font-medium text-slate-700 mb-1"
                          >
                            Online Courier &amp; In-Store Pickup Workflow *
                          </label>
                          <input
                            id="biz-hybrid-fulfillment"
                            type="text"
                            required
                            minLength={8}
                            value={fulfillmentPlan}
                            onChange={(e) => setFulfillmentPlan(e.target.value)}
                            placeholder="e.g., Walk-in counter pickup daily plus JNE/SiCepat dispatch before 17:00 WIB"
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {businessPresenceMode === 'online_digital' && (
                  <div className="space-y-3 pt-1 border-t border-slate-200">
                    <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Online-only merchants must complete 3 legitimacy checks (store link, supplier source, and fulfillment plan). NIB / SIUP / Business ID is optional.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="biz-online-url"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Official HTTPS Store / Marketplace URL *
                        </label>
                        <input
                          id="biz-online-url"
                          type="url"
                          required
                          value={onlineStoreUrl}
                          onChange={(e) => setOnlineStoreUrl(e.target.value)}
                          placeholder="https://tokopedia.com/your-store"
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="biz-nib-npwp"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          NIB / SIUP / Business ID (Optional)
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            id="biz-nib-npwp"
                            type="text"
                            maxLength={80}
                            value={businessRegistrationId}
                            onChange={(e) => {
                              setBusinessRegistrationId(e.target.value);
                              setGovVerification(null);
                              setGovVerifyError('');
                            }}
                            placeholder="Optional · e.g., NIB-9120301849102"
                            className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                          />
                          <button
                            type="button"
                            data-testid="verify-business-id-btn"
                            disabled={verifyingGovId || !businessRegistrationId.trim()}
                            onClick={() => void handleVerifyBusinessId()}
                            className="px-2.5 py-2 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 border border-indigo-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {verifyingGovId ? 'Checking...' : 'Verify Gov ID'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {(govVerifyError || govVerification) && (
                      <div
                        data-testid="gov-verification-panel"
                        className={`p-3 rounded-lg border text-[11px] space-y-2 ${
                          govVerifyError || govVerification?.status === 'invalid_format'
                            ? 'bg-rose-50 border-rose-200 text-rose-900'
                            : govVerification?.status === 'verified_official_source'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                              : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        {govVerifyError ? (
                          <p className="font-medium">{govVerifyError}</p>
                        ) : govVerification ? (
                          <>
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="font-semibold flex items-center gap-1.5">
                                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                {govVerification.status === 'verified_official_source'
                                  ? `Official Gov Source Match (${govVerification.documentType})`
                                  : govVerification.status === 'invalid_format'
                                    ? `Invalid Official Format (${govVerification.documentType})`
                                    : govVerification.status === 'live_lookup_unavailable'
                                      ? `Valid ${govVerification.documentType} Format · Manual Portal Check`
                                      : `Valid ${govVerification.documentType} Format · Gov Portal Check`}
                              </span>
                              <span className="font-mono text-[10px] opacity-80">
                                {govVerification.normalizedId}
                              </span>
                            </div>
                            <p className="leading-relaxed">{govVerification.summary}</p>
                            {govVerification.matchedGovernmentSources.length > 0 && (
                              <div className="space-y-1 pt-1 border-t border-current/15">
                                <p className="font-semibold text-[10px] uppercase tracking-wider">
                                  Matched Official .go.id Sources:
                                </p>
                                <ul className="space-y-1">
                                  {govVerification.matchedGovernmentSources.map((src) => (
                                    <li key={src.url}>
                                      <a
                                        href={src.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 underline font-medium hover:opacity-80 break-all"
                                      >
                                        <span>{src.title}</span>
                                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      </a>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            <div className="pt-1 border-t border-current/15 space-y-1">
                              <p className="font-semibold text-[10px] uppercase tracking-wider">
                                Official Government Verification Portals:
                              </p>
                              <div className="flex flex-wrap gap-2">
                                {govVerification.officialPortals.map((portal) => (
                                  <a
                                    key={portal.id}
                                    href={portal.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/80 border border-slate-200 text-slate-800 hover:bg-white text-[10px] font-medium"
                                  >
                                    <span>{portal.label}</span>
                                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                                  </a>
                                ))}
                              </div>
                            </div>
                          </>
                        ) : null}
                      </div>
                    )}
                    <div>
                      <label
                        htmlFor="biz-supplier-proof"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Supplier / Stock Source Verification *
                      </label>
                      <input
                        id="biz-supplier-proof"
                        type="text"
                        required
                        minLength={8}
                        value={supplierProof}
                        onChange={(e) => setSupplierProof(e.target.value)}
                        placeholder="e.g., Official distributor invoice from PT Erajaya / Direct Digipos stock"
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="biz-fulfillment-plan"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Order Fulfillment &amp; Refund Handling Workflow *
                      </label>
                      <input
                        id="biz-fulfillment-plan"
                        type="text"
                        required
                        minLength={8}
                        value={fulfillmentPlan}
                        onChange={(e) => setFulfillmentPlan(e.target.value)}
                        placeholder="e.g., Same-day JNE/J&T dispatch with AWB uploaded to TSNChatbot within 4 hours"
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                )}

                {businessPresenceMode === 'freelance_student' && (
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <p className="text-[11px] font-medium text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
                      Student / Freelance Starter waives legal NIB/NPWP requirements (minimum age 13+). Complete your Primary Occupation, Product Category, Expected Business Model, and product details below.
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="starter-occupation"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Primary Occupation *
                        </label>
                        <select
                          id="starter-occupation"
                          data-testid="starter-occupation-select"
                          value={starterOccupation}
                          onChange={(e) =>
                            setStarterOccupation(e.target.value as StarterOccupationType)
                          }
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                        >
                          <option value="student">High School / University Student</option>
                          <option value="freelancer">Independent Freelancer / Designer / Dev</option>
                          <option value="early_startup">Early-Stage Startup / Campus Team</option>
                          <option value="creator_hobbyist">Handmade Creator / Crafter</option>
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="starter-product-category"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Product Category *
                        </label>
                        <input
                          id="starter-product-category"
                          data-testid="starter-product-category-input"
                          type="text"
                          list="starter-product-category-options"
                          required
                          minLength={2}
                          value={starterProductCategory}
                          onChange={(e) => setStarterProductCategory(e.target.value)}
                          placeholder="e.g., Handmade Crafts, Digital Templates, Snacks"
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                        />
                        <datalist id="starter-product-category-options">
                          <option value="Handmade Crafts & Merch" />
                          <option value="Digital Templates & Graphics" />
                          <option value="Food & Beverage Snacks" />
                          <option value="Custom Apparel & Accessories" />
                          <option value="Discord Bot & Tech Services" />
                          <option value="Study Notes & Tutoring" />
                        </datalist>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="starter-business-model"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Expected Business Model *
                        </label>
                        <input
                          id="starter-business-model"
                          data-testid="starter-business-model-input"
                          type="text"
                          required
                          minLength={8}
                          value={expectedBusinessModel}
                          onChange={(e) => setExpectedBusinessModel(e.target.value)}
                          placeholder="e.g., Made-to-order commissions & weekend campus drops"
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="starter-channel"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Primary Sales Channel / Social Handle *
                        </label>
                        <input
                          id="starter-channel"
                          type="text"
                          required
                          minLength={4}
                          value={primarySalesChannel}
                          onChange={(e) => setPrimarySalesChannel(e.target.value)}
                          placeholder="e.g., Instagram @bykiran.craft & Discord Server"
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="starter-product-origin"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        What Products or Services Do You Make / Sell &amp; Where Are They Sourced? *
                      </label>
                      <input
                        id="starter-product-origin"
                        type="text"
                        required
                        minLength={12}
                        value={productOrServiceOrigin}
                        onChange={(e) => setProductOrServiceOrigin(e.target.value)}
                        placeholder="e.g., Custom Discord bots, Notion study templates, and hand-crocheted keychains made to order"
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="starter-fulfillment"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Delivery Turnaround &amp; Buyer Refund Guarantee *
                      </label>
                      <input
                        id="starter-fulfillment"
                        type="text"
                        required
                        minLength={10}
                        value={fulfillmentPlan}
                        onChange={(e) => setFulfillmentPlan(e.target.value)}
                        placeholder="e.g., Digital assets delivered via Discord within 2 hours; 100% refund if delayed over 24h"
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="starter-guardian-contact"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          {requiresGuardianContact
                            ? 'Parent / Guardian / Advisor Name & Contact (Required under 17) *'
                            : 'Parent / Mentor / Campus Advisor Contact (Optional)'}
                        </label>
                        <input
                          id="starter-guardian-contact"
                          type="text"
                          required={requiresGuardianContact}
                          minLength={requiresGuardianContact ? 8 : undefined}
                          value={guardianOrSupervisorContact}
                          onChange={(e) => setGuardianOrSupervisorContact(e.target.value)}
                          placeholder="e.g., Ibu Maya (Mother) - +62 812-9000-1122"
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="starter-portfolio-url"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Portfolio / Shop Link (Optional)
                        </label>
                        <input
                          id="starter-portfolio-url"
                          type="url"
                          value={onlineStoreUrl}
                          onChange={(e) => setOnlineStoreUrl(e.target.value)}
                          placeholder="https://linktr.ee/yourproject"
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* WORKER / STORE STAFF KYC + BINDING SECTION */}
            {mode === 'register' && accountCategory === 'worker' && (
              <div className="p-4 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-3.5">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  <p className="text-xs font-semibold text-slate-900">
                    Employer Store Verification &amp; Special Binding Code
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="worker-store-id"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Business Owner Store / Bot ID *
                    </label>
                    <input
                      id="worker-store-id"
                      type="text"
                      required
                      value={targetStoreId}
                      onChange={(e) => setTargetStoreId(e.target.value)}
                      placeholder="e.g., bot1"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="worker-binding-code"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Special Worker Binding Code *
                    </label>
                    <input
                      id="worker-binding-code"
                      type="text"
                      required
                      value={boundInviteCode}
                      onChange={(e) => setBoundInviteCode(e.target.value)}
                      placeholder="e.g., TSN-BOT1-XXXXXX"
                      className="w-full px-3 py-2 text-sm font-mono uppercase bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="worker-owner-name"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Employer / Owner Name
                    </label>
                    <input
                      id="worker-owner-name"
                      type="text"
                      value={employerOwnerName}
                      onChange={(e) => setEmployerOwnerName(e.target.value)}
                      placeholder="e.g., Raka Pratama"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="worker-job-role"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Assigned Job Role *
                    </label>
                    <input
                      id="worker-job-role"
                      type="text"
                      required
                      value={jobRole}
                      onChange={(e) => setJobRole(e.target.value)}
                      placeholder="e.g., POS Cashier & Dispatch Admin"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>

                <p className="text-[11px] text-emerald-900 leading-relaxed">
                  Each store allows up to <strong>3 bound workers</strong>. If your Business Owner enabled auto-login, your bound session activates automatically after completing this first sign-in.
                </p>
              </div>
            )}

            {/* Interactive Step 1 Anti-AI Visual Image CAPTCHA + Anti-Bot Honeypot */}
            {mode === 'register' && (
              <div>
                {/* Invisible honeypot trap — never shown to human users */}
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="auth-website-hp">Leave this blank</label>
                  <input
                    id="auth-website-hp"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                <VisualCaptchaChallenge
                  label="Step 1 of 2 — Visual Anti-Bot Security Image *"
                  challenge={challenge}
                  answer={captchaAnswer}
                  onAnswerChange={setCaptchaAnswer}
                  onRefresh={() => void loadCaptchaChallenge()}
                  loading={captchaLoading}
                  inputId="auth-captcha-answer"
                  imageTestId="auth-captcha-image"
                  containerTestId="auth-captcha-prompt"
                  inputMode="numeric"
                  placeholder="Enter numeric result"
                  refreshLabel="New Image"
                  helperText="Clicking submit opens a 2nd independent image verification before your account is created."
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || isSigningInGoogle}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {mode === 'login' ? (
                <>
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  {submitting ? 'Signing in...' : 'Sign In to Workspace'}
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                  {submitting
                    ? 'Verifying & Creating Account...'
                    : accountCategory === 'business_owner'
                      ? 'Create Business Owner Account'
                      : 'Verify Binding Code & Join Store'}
                </>
              )}
            </button>
          </form>
        </section>

        {/* Right: Multi-Tenant Role Isolation & Security Rules */}
        <aside className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Platform Owner Governance
                </h2>
                <p className="text-xs font-mono text-indigo-700 mt-0.5">
                  {OWNER_ADMIN_EMAIL}
                </p>
              </div>
            </div>
            <ul className="space-y-2 text-xs text-slate-600">
              {[
                'Approves or rejects new Business Owner store bot requests via signed Mail Verification URL',
                'Audits every registration & bot request for IP verification, scripted bots, and AI user-agents',
                'Manages fleet Google Drive vaults & platform security telemetry',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5">
            <div className="flex items-start gap-3">
              <Building2 className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Business Owner Isolation (Max 5 Bots)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Strictly isolated per owner — zero cross-owner data mixing
                </p>
              </div>
            </div>
            <ul className="space-y-2 text-xs text-slate-600">
              {[
                'View & manage only your own bots, analytics, webhooks, and orders',
                'Request new store bots with verified email + phone, 5-min OTP codes & CAPTCHA',
                'Bind up to 3 Worker accounts per store and toggle post-sign-in auto-login',
                'Upload official QRIS / KlikBCA Bisnis VA credentials & custom brand logo',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5">
            <div className="flex items-start gap-3">
              <Store className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Bound Worker Staff (Max 3 / Store)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Requires Employer Store ID &amp; Special Binding Code
                </p>
              </div>
            </div>
            <ul className="space-y-2 text-xs text-slate-600">
              {[
                'Scoped strictly to Store POS, Catalog Stock, Simulator & Expedition Tracking',
                'Blocked from creating bots, editing certified bank QR, or viewing Main Station',
                'Secure HttpOnly auto-login cookie activates only after authenticated first sign-in',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      {/* Step 2 of 2: Final Anti-Bot Image Verification Modal */}
      {secondCaptchaOpen && (
        <div
          data-testid="second-captcha-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="second-captcha-title"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="second-captcha-title"
                    className="text-sm font-bold text-slate-900"
                  >
                    Step 2 of 2 — Final Anti-Bot Verification
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {accountCategory === 'business_owner'
                      ? 'Confirm you are human before creating your Business Owner account.'
                      : 'Confirm you are human before verifying your binding code & joining the store.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close second verification modal"
                onClick={() => setSecondCaptchaOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {secondModalError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {secondModalError}
              </div>
            )}

            <form onSubmit={handleConfirmSecondVerification} className="space-y-4">
              <VisualCaptchaChallenge
                label="Distorted 6-Character Security Image *"
                challenge={secondChallenge}
                answer={secondCaptchaAnswer}
                onAnswerChange={setSecondCaptchaAnswer}
                onRefresh={() => void loadSecondCaptchaChallenge()}
                loading={secondCaptchaLoading}
                inputId="second-captcha-answer"
                inputTestId="second-captcha-input"
                imageTestId="second-captcha-image"
                uppercase
                maxLength={10}
                autoFocus
                compact
                placeholder="Type the 6 characters (e.g., K7M4XP)"
                refreshLabel="New Code Image"
              />

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSecondCaptchaOpen(false)}
                  disabled={submitting}
                  className="px-3.5 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Back to Form
                </button>
                <button
                  type="submit"
                  data-testid="confirm-second-captcha-btn"
                  disabled={submitting || secondCaptchaLoading}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  {submitting
                    ? 'Verifying Both Checks...'
                    : accountCategory === 'business_owner'
                      ? 'Confirm 2nd Check & Create Account'
                      : 'Confirm 2nd Check & Join Store'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
