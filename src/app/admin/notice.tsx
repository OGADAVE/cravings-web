export function Notice({ notice, error }: { notice?: string; error?: string }) {
  if (error) return <p className="banner banner-err" role="alert">{error}</p>;
  if (notice) return <p className="banner banner-ok" role="status">{notice}</p>;
  return null;
}
