import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import './index.css';
import './styles/petnova-upgrade.css';
import { AuthProvider } from './lib/auth';
import { NotificationsProvider } from './lib/notifications';
import { ToastProvider } from './components/Toast';
import { Layout, Protected } from './components/Layout';
import Home from './pages/Home';
import Login from './pages/Login';
import ResetPassword from './pages/ResetPassword';
import Verify from './pages/Verify';
import ReportHub from './pages/ReportHub';
import ReportPet from './pages/ReportPet';
import Pets from './pages/Pets';
import PetDetails from './pages/PetDetails';
import Match from './pages/Match';
import Sighting from './pages/Sighting';
import Rescue from './pages/Rescue';
import Emergency from './pages/Emergency';
import Stories from './pages/Stories';
import Care from './pages/Care';
import QrPublic from './pages/QrPublic';
import Dashboard from './pages/Dashboard';
import Admin from './pages/Admin';
import Welcome from './pages/Welcome';
import CommunityFeed from './pages/CommunityFeed';
import FoundPetReport from './pages/FoundPetReport';
import IdentifyPet from './pages/IdentifyPet';
import CampaignRedirect from './pages/CampaignRedirect';

if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <NotificationsProvider>
            <Routes>
              <Route element={<Layout />}>
                <Route path="/" element={<Home />} />
                <Route path="/login" element={<Login />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/welcome" element={<Protected><Welcome /></Protected>} />
                <Route path="/verify" element={<Verify />} />
                <Route path="/report" element={<ReportHub />} />
                <Route path="/report/:kind" element={<Protected><ReportPet /></Protected>} />
                <Route path="/pets" element={<Pets />} />
                <Route path="/pets/:kind/:id" element={<PetDetails />} />
                <Route path="/match" element={<Protected><Match /></Protected>} />
                <Route path="/sighting/:lostId?" element={<Protected><Sighting /></Protected>} />
                <Route path="/rescue" element={<Rescue />} />
                <Route path="/emergency" element={<Emergency />} />
                <Route path="/stories" element={<Stories />} />
                <Route path="/care" element={<Care />} />
                <Route path="/feed" element={<CommunityFeed />} />
                <Route path="/identify" element={<IdentifyPet />} />
                <Route path="/scan" element={<FoundPetReport defaultTab="qr" />} />
                <Route path="/found-pet" element={<FoundPetReport defaultTab="found_form" />} />
                <Route path="/q/:code" element={<QrPublic />} />
                <Route path="/pet/identify/:token" element={<QrPublic />} />
                <Route path="/c/:slug" element={<CampaignRedirect />} />
                <Route path="/dashboard" element={<Protected><Dashboard /></Protected>} />
                <Route path="/admin" element={<Protected admin><Admin /></Protected>} />
                <Route path="*" element={<div className="py-24 text-center text-2xl">Page not found 🐾</div>} />
              </Route>
            </Routes>
          </NotificationsProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
