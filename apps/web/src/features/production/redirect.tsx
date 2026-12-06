import { Navigate, useParams } from 'react-router';

/** Keeps old links (notifications use `/production/machines/:id`) working. */
export function RedirectWithId({ to }: { to: string }) {
  const { id = '' } = useParams();
  return <Navigate to={`${to}/${id}`} replace />;
}
