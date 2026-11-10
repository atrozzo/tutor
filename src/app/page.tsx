export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="max-w-md text-center space-y-3">
        <h1 className="text-3xl font-semibold">AI Tutor</h1>
        <p className="text-base opacity-80">
          The app is running. Login and the learning path arrive in the next stories.
        </p>
        <p className="text-sm opacity-60">
          Status: <a className="underline" href="/api/health">/api/health</a>
        </p>
      </div>
    </main>
  );
}
