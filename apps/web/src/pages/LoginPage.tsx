import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { LogIn, ShieldCheck, UserPlus } from 'lucide-react';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { useToast } from '../components/Toast';
import { api, ApiError } from '../api/client';
import { queryKeys, useAuthStatus } from '../api/queries';
import type { AuthUser } from '../api/types';

export function LoginPage() {
  const auth = useAuthStatus();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const setupNeeded = auth.data?.setupNeeded ?? false;

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: async () => {
      if (setupNeeded) {
        if (password !== confirmPassword) throw new ApiError(0, 'VALIDATION', 'Passwords do not match');
        const envelope = await api.post<{ user: AuthUser }>('/auth/setup', { username, password, confirmPassword });
        return envelope.user;
      }
      const envelope = await api.post<{ user: AuthUser }>('/auth/login', { username, password });
      return envelope.user;
    },
    onSuccess: (user) => {
      qc.setQueryData(queryKeys.authMe, user);
      void qc.invalidateQueries({ queryKey: queryKeys.authStatus });
      toast.push({ tone: 'success', title: setupNeeded ? 'Admin account created' : 'Signed in', description: `Welcome, ${user.username}.` });
      navigate('/');
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        if (error.isNotMounted) {
          toast.push({ tone: 'info', title: 'Auth API not yet mounted', description: `POST /auth/${setupNeeded ? 'setup' : 'login'} answered ${error.status}.` });
        } else if (error.code === 'UNAUTHORIZED') {
          setFieldError('Incorrect username or password.');
        } else {
          setFieldError(error.message);
        }
      } else {
        setFieldError('Unexpected error.');
      }
    },
  });

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg p-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-6 shadow-[var(--app-shadow)]">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <img src="/favicon.svg" alt="" className="size-10 rounded-lg" width={40} height={40} />
          <h1 className="text-xl font-semibold text-fg">
            {setupNeeded ? 'Set up Imgbrd Grabber' : 'Welcome back'}
          </h1>
          <p className="text-sm text-fg-muted">
            {setupNeeded ? 'Create the first admin account to secure this instance.' : 'Sign in to your dashboard.'}
          </p>
        </div>

        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setFieldError(null);
            submit.mutate();
          }}
        >
          <Input
            label="Username"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            autoFocus
          />
          <Input
            label="Password"
            type="password"
            autoComplete={setupNeeded ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            error={fieldError ?? undefined}
          />
          {setupNeeded ? (
            <Input
              label="Confirm password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
            />
          ) : null}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="mt-2 w-full"
            loading={submit.isPending}
            leadingIcon={setupNeeded ? <UserPlus className="size-4" aria-hidden="true" /> : <LogIn className="size-4" aria-hidden="true" />}
          >
            {setupNeeded ? 'Create admin account' : 'Sign in'}
          </Button>
        </form>

        <p className="mt-4 flex items-center justify-center gap-1 text-xs text-fg-subtle">
          <ShieldCheck className="size-3.5" aria-hidden="true" /> Session cookies are httpOnly and same-origin.
        </p>
      </div>
    </div>
  );
}
