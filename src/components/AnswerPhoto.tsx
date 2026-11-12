/** The photo of a worked-problem answer (S32), as a small picture that opens full size. */
export function AnswerPhoto({ quizId, questionId, version, label = "Photo of the working" }: { quizId: number; questionId: number; version?: number; label?: string }) {
  const src = `/api/quizzes/${quizId}/answers/${questionId}/photo${version ? `?v=${version}` : ""}`;
  return (
    <a href={src} target="_blank" rel="noreferrer" className="inline-block">
      {/* eslint-disable-next-line @next/next/no-img-element -- a private, per-user image served by a route handler */}
      <img src={src} alt={label} className="max-h-48 rounded-lg border border-black/15 dark:border-white/20" />
    </a>
  );
}
