export default function RootLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="Loading BelConnect"
      className="min-h-[60vh] flex flex-col items-center justify-center px-4 py-16 bg-background"
    >
      <div className="h-10 w-10 rounded-full border-4 border-blue-600/20 border-t-blue-600 animate-spin" />
      <p className="mt-4 text-sm font-medium text-muted-foreground">
        Loading BelConnect...
      </p>
    </main>
  );
}
