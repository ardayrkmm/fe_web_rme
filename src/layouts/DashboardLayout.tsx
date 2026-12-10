import { Outlet } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import Topbar from '../components/Topbar';
import { useEffect, useState } from 'react';
import { useAuthStore } from '../store/useAuthStore';
import apiClient from '../api/axios';

const DashboardLayout = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  // Pre-warm cache master RME secara bertahap (sequential) agar tidak membebani server lokal
  useEffect(() => {
    if (!isAuthenticated || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const endpoints = [
        '/patients?page=1&per_page=100',
        '/physiotherapists?page=1&per_page=100',
        '/service-masters?page=1&per_page=100',
        '/patient-categories',
        '/genders',
      ];
      for (const endpoint of endpoints) {
        if (cancelled || (typeof navigator !== 'undefined' && !navigator.onLine)) break;
        try {
          await apiClient.get(endpoint);
        } catch {
          // Abaikan error pre-warm
        }
      }
    }, 2500);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAuthenticated]);

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden font-sans">
      <Sidebar open={sidebarOpen} setOpen={setSidebarOpen} />
      
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <Topbar setSidebarOpen={setSidebarOpen} />
        
        <main className="flex-1 overflow-x-hidden overflow-y-auto bg-slate-50 p-4 md:p-6 lg:p-8">
          <div className="mx-auto max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
};

export default DashboardLayout;
