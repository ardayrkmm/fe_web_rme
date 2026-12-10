import { useEffect } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { AppRouter } from './routes';
import { Toaster } from 'sonner';
import { queryClient } from './lib/queryClient';
import { offlineEngine } from './api/axios';

function App() {
  useEffect(() => {
    return offlineEngine.startBackgroundSync();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AppRouter />
      <Toaster position="top-right" richColors />
    </QueryClientProvider>
  );
}

export default App;
