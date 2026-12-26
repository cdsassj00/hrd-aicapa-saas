import { useViewportFit } from '@/hooks/useViewportFit';
import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { DashboardLayout } from "@/components/DashboardLayout";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { FullscreenLoader } from "@/components/FullscreenLoader";
import LoginPage from "@/pages/LoginPage";
import AuthCallback from "@/pages/AuthCallback";
import ApplicantMyPage from "@/pages/applicant/ApplicantMyPage";
import WaitingRoom from "@/pages/applicant/WaitingRoom";
import ExamPage from "@/pages/applicant/ExamPage";
import SubmittedPage from "@/pages/applicant/SubmittedPage";
import ResultsPage from "@/pages/applicant/ResultsPage";
import MonitorDashboard from "@/pages/examiner/MonitorDashboard";
import EventLogPage from "@/pages/examiner/EventLogPage";
import ExamManagePage from "@/pages/admin/ExamManagePage";
import QuestionBankPage from "@/pages/admin/QuestionBankPage";
import GradingPage from "@/pages/admin/GradingPage";
import CandidateReportPage from "@/pages/admin/CandidateReportPage";
import CertificationsPage from "@/pages/admin/CertificationsPage";
import StatsPage from "@/pages/admin/StatsPage";
import OrgMembersPage from "@/pages/admin/OrgMembersPage";
import SettingsPage from "@/pages/admin/SettingsPage";
import BillingPage from "@/pages/admin/BillingPage";
import FaceCompareTestPage from "@/pages/admin/FaceCompareTestPage";
import PlatformDashboard from "@/pages/platform/PlatformDashboard";
import AdminHomePage from "@/pages/admin/AdminHomePage";
import { PlatformRoute } from "@/components/PlatformRoute";
import RecordingReviewPage from "@/pages/admin/RecordingReviewPage";
import ResetPasswordPage from "@/pages/ResetPasswordPage";
import NotFound from "@/pages/NotFound";
import OnboardingPage from "@/pages/OnboardingPage";
import AcceptInvitePage from "@/pages/AcceptInvitePage";

const queryClient = new QueryClient();

const routes = {
  applicant: '/applicant',
  examiner: '/examiner/monitor',
  org_owner: '/admin',
  org_admin: '/admin',
  viewer: '/admin/certifications',
} as const;

function HomeRedirect() {
  const { user, role, loading, needsOnboarding, isPlatformAdmin } = useAuth();

  if (loading) return <FullscreenLoader message="세션 확인 중..." />;
  if (!user) return <Navigate to="/login" replace />;
  // 조직에 속하지 않은 플랫폼 운영자는 운영 화면으로(온보딩은 관리자 후보용이다).
  if (needsOnboarding && isPlatformAdmin) return <Navigate to="/platform" replace />;
  // 소속 조직이 없으면 볼 수 있는 데이터가 하나도 없다 — 온보딩으로.
  if (needsOnboarding) return <Navigate to="/onboarding" replace />;

  return <Navigate to={routes[role] || '/applicant'} replace />;
}

/** 로그인 뒤 제품 화면 전체. 공개 체험(src/demo/DemoApp)도 이 표를 그대로 써서 실제 화면과 같아진다. */
export const productRoutes = (
  <Route element={<DashboardLayout />}>
    {/* 응시자 */}
    <Route path="/applicant" element={<ProtectedRoute allowedRoles={['applicant', 'org_admin', 'org_owner']}><ApplicantMyPage /></ProtectedRoute>} />
    <Route path="/applicant/waiting-room/:sessionId" element={<ProtectedRoute allowedRoles={['applicant', 'org_admin', 'org_owner']}><WaitingRoom /></ProtectedRoute>} />
    <Route path="/applicant/exam/:sessionId" element={<ProtectedRoute allowedRoles={['applicant', 'org_admin', 'org_owner']}><ExamPage /></ProtectedRoute>} />
    <Route path="/applicant/submitted/:sessionId?" element={<ProtectedRoute allowedRoles={['applicant', 'org_admin', 'org_owner']}><SubmittedPage /></ProtectedRoute>} />
    <Route path="/applicant/results/:sessionId" element={<ProtectedRoute allowedRoles={['applicant', 'org_admin', 'org_owner']}><ResultsPage /></ProtectedRoute>} />
    {/* 감독관 */}
    <Route path="/examiner/monitor" element={<ProtectedRoute allowedRoles={['examiner', 'org_admin', 'org_owner']}><MonitorDashboard /></ProtectedRoute>} />
    <Route path="/examiner/events" element={<ProtectedRoute allowedRoles={['examiner', 'org_admin', 'org_owner']}><EventLogPage /></ProtectedRoute>} />
    {/* 관리자 */}
    <Route path="/admin" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><AdminHomePage /></ProtectedRoute>} />
    <Route path="/admin/exams" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><ExamManagePage /></ProtectedRoute>} />
    <Route path="/admin/questions" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><QuestionBankPage /></ProtectedRoute>} />
    <Route path="/admin/grading" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><GradingPage /></ProtectedRoute>} />
    <Route path="/admin/report/:sessionId" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><CandidateReportPage /></ProtectedRoute>} />
    <Route path="/admin/certifications" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner', 'viewer']}><CertificationsPage /></ProtectedRoute>} />
    <Route path="/admin/stats" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner', 'viewer']}><StatsPage /></ProtectedRoute>} />
    <Route path="/admin/members" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><OrgMembersPage /></ProtectedRoute>} />
    <Route path="/admin/billing" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><BillingPage /></ProtectedRoute>} />
    <Route path="/admin/settings" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><SettingsPage /></ProtectedRoute>} />
    <Route path="/admin/recordings" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><RecordingReviewPage /></ProtectedRoute>} />
    <Route path="/admin/face-compare-test" element={<ProtectedRoute allowedRoles={['org_admin', 'org_owner']}><FaceCompareTestPage /></ProtectedRoute>} />
  </Route>
);

function ReloadPage() {
  useEffect(() => { window.location.replace(window.location.href); }, []);
  return null;
}

/** Routes always render; per-route guards handle loading state to avoid a
 *  top-level blank screen that the preview iframe mistakes for a blank page
 *  and reloads, causing login/dashboard flicker. */
function AuthGate() {
  useViewportFit();
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/onboarding" element={<OnboardingPage />} />
      <Route path="/platform" element={<PlatformRoute><PlatformDashboard /></PlatformRoute>} />
      <Route path="/invite/accept" element={<AcceptInvitePage />} />
      {/* 공개 체험은 별도 앱(src/demo/DemoApp)이 띄운다 — 앱 안에서 이동해 왔으면 새로 불러온다 */}
      <Route path="/demo/*" element={<ReloadPage />} />
      <Route path="/" element={<HomeRedirect />} />
      {productRoutes}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <AuthProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <AuthGate />
        </BrowserRouter>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
