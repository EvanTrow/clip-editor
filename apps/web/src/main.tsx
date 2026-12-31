import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast, Toaster } from 'sonner';
import '@fontsource-variable/inter';
import './styles/index.css';
import { App } from './app';
import { TooltipProvider } from './components/ui/tooltip';
import { ApiError } from './lib/api';

const queryClient = new QueryClient({
	mutationCache: new MutationCache({ onError: (error) => void toast.error(error.message) }),
	defaultOptions: {
		// Retry network and server errors, but not 4xx responses.
		queries: { staleTime: Infinity, retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2 },
	},
});

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<QueryClientProvider client={queryClient}>
			<TooltipProvider>
				<App />
				<Toaster theme='dark' position='bottom-left' richColors closeButton />
			</TooltipProvider>
		</QueryClientProvider>
	</StrictMode>
);
