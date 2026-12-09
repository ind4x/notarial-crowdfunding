import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Web3WalletProvider } from "./contexts/Web3WalletContext";
import { IdentityAndKeysProvider } from "./contexts/IdentityAndKeysContext";
import { AppShell } from "./components/AppShell";
import { RoleGuard } from "./components/RoleGuard";
import { CataloguePage } from "./pages/CataloguePage";
import { CampaignDetailPage } from "./pages/CampaignDetailPage";
import { OnboardingKycPage } from "./pages/OnboardingKycPage";
import { InvestorPortfolioPage } from "./pages/InvestorPortfolioPage";
import { PublicVerifyPage } from "./pages/PublicVerifyPage";
import { CreateCampaignPage } from "./pages/CreateCampaignPage";
import { IssuerDashboardPage } from "./pages/IssuerDashboardPage";
import { SecondaryMarketPage } from "./pages/SecondaryMarketPage";
import { NotaryConsolePage } from "./pages/NotaryConsolePage";
import { HelpGuidePage } from "./pages/HelpGuidePage";

export function App() {
  return (
    <BrowserRouter>
      <Web3WalletProvider>
        <IdentityAndKeysProvider>
          <AppShell>
            <Routes>
              <Route path="/" element={<CataloguePage />} />
              <Route path="/campaigns/:address" element={<CampaignDetailPage />} />
              <Route path="/onboarding" element={<OnboardingKycPage />} />
              <Route
                path="/portfolio"
                element={
                  <RoleGuard required="investor">
                    <InvestorPortfolioPage />
                  </RoleGuard>
                }
              />
              <Route path="/market" element={<SecondaryMarketPage />} />
              <Route path="/verify" element={<PublicVerifyPage />} />
              <Route path="/issuer/new" element={<CreateCampaignPage />} />
              <Route
                path="/issuer/campaigns/:address"
                element={
                  <RoleGuard required="issuer">
                    <IssuerDashboardPage />
                  </RoleGuard>
                }
              />
              <Route path="/notary" element={<NotaryConsolePage />} />
              <Route path="/aide" element={<HelpGuidePage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AppShell>
        </IdentityAndKeysProvider>
      </Web3WalletProvider>
    </BrowserRouter>
  );
}

export default App;
