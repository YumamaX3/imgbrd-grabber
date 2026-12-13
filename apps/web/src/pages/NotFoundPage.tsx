import { Link } from 'react-router-dom';
import { Button } from '../components/Button';

export function NotFoundPage() {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 text-center">
      <p className="font-mono text-5xl font-semibold text-accent">404</p>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold text-fg">This shore does not exist</h1>
        <p className="text-sm text-fg-muted">The page you followed is not part of the dashboard.</p>
      </div>
      <Link to="/">
        <Button variant="primary">Back to Overview</Button>
      </Link>
    </div>
  );
}
