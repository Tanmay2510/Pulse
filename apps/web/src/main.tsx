import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Tooltip } from "radix-ui";
import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";
import "./index.css";
import { AuthProvider } from "./auth/AuthProvider";
import { RequireAuth } from "./auth/RequireAuth";
import { LiveProvider } from "./live/LiveProvider";
import { AppShell } from "./layout/AppShell";
import { ThemeProvider, useTheme } from "./theme/ThemeProvider";
import { LiveEarthPage } from "./pages/LiveEarthPage";
import { NotFoundPage } from "./pages/PlaceholderPages";
import { StatsPage } from "./pages/StatsPage";
import { AskPage } from "./pages/AskPage";
import { BriefingsPage } from "./pages/BriefingsPage";
import { PlacesPage } from "./pages/PlacesPage";
import { LoginPage } from "./pages/auth/LoginPage";
import { RegisterPage } from "./pages/auth/RegisterPage";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } },
});

function Toasts() {
  const { theme } = useTheme();
  return <Toaster theme={theme} position="top-center" richColors closeButton />;
}

function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route element={<AppShell />}>
        <Route index element={<LiveEarthPage />} />
        <Route path="stats" element={<StatsPage />} />
        <Route element={<RequireAuth />}>
          <Route path="places" element={<PlacesPage />} />
          <Route path="briefings" element={<BriefingsPage />} />
          <Route path="ask" element={<AskPage />} />
          <Route path="ask/:chatId" element={<AskPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AuthProvider>
            <LiveProvider>
              {/* Respect the "reduce motion" setting of the device for every animation. */}
              <MotionConfig reducedMotion="user">
                <Tooltip.Provider delayDuration={300}>
                  <App />
                  <Toasts />
                </Tooltip.Provider>
              </MotionConfig>
            </LiveProvider>
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
