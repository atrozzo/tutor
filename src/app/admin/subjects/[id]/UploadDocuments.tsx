"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useHydrated } from "@/components/useHydrated";
import { MAX_UPLOAD_BYTES, UNSUPPORTED_UPLOAD_MESSAGE, UPLOAD_EXTENSIONS } from "@/db/enums";
import { formatBytes } from "@/lib/format";

type Item = { key: string; name: string; status: "waiting" | "uploading" | "done" | "error"; progress: number; message?: string };

const ACCEPT = UPLOAD_EXTENSIONS.join(",");

function quickCheck(file: File): string | null {
  const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (!(UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) return UNSUPPORTED_UPLOAD_MESSAGE;
  if (file.size > MAX_UPLOAD_BYTES) return `This file is larger than ${formatBytes(MAX_UPLOAD_BYTES)}.`;
  if (file.size === 0) return "This file is empty.";
  return null;
}

/** Upload one file with progress (fetch has no upload progress, XHR does). */
function uploadFile(subjectId: number, file: File, onProgress: (p: number) => void): Promise<string | null> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/subjects/${subjectId}/documents`);
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status === 201) return resolve(null);
      try {
        resolve(JSON.parse(xhr.responseText).error ?? "Upload failed.");
      } catch {
        resolve("Upload failed.");
      }
    };
    xhr.onerror = () => resolve("Upload failed. Check the connection and try again.");
    xhr.send(file);
  });
}

export function UploadDocuments({ subjectId }: { subjectId: number }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const hydrated = useHydrated();

  const update = (key: string, patch: Partial<Item>) =>
    setItems((list) => list.map((it) => (it.key === key ? { ...it, ...patch } : it)));

  async function onFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const batch = Array.from(files).map((file, i) => ({
      file,
      item: { key: `${Date.now()}-${i}`, name: file.name, status: "waiting", progress: 0 } as Item,
    }));
    setItems(batch.map((b) => b.item));
    setBusy(true);

    let uploaded = 0;
    for (const { file, item } of batch) {
      const problem = quickCheck(file);
      if (problem) {
        update(item.key, { status: "error", message: problem });
        continue;
      }
      update(item.key, { status: "uploading" });
      const err = await uploadFile(subjectId, file, (p) => update(item.key, { progress: p }));
      if (err) {
        update(item.key, { status: "error", message: err });
      } else {
        update(item.key, { status: "done", progress: 1 });
        uploaded++;
      }
    }

    setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
    if (uploaded > 0) router.refresh();
  }

  return (
    <div className="space-y-3">
      <label className="block space-y-1">
        <span className="text-sm font-medium">
          Add files (PDF, Word .docx, .txt or .md, up to {formatBytes(MAX_UPLOAD_BYTES)} each)
        </span>
        <input
          ref={inputRef}
          type="file"
          name="files"
          multiple
          accept={ACCEPT}
          disabled={busy || !hydrated}
          onChange={(e) => onFiles(e.target.files)}
          className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-blue-600 file:px-4 file:py-2 file:text-white hover:file:bg-blue-700"
        />
      </label>

      {items.length > 0 && (
        <ul className="space-y-2" aria-label="Upload progress" aria-live="polite">
          {items.map((it) => (
            <li key={it.key} className="text-sm">
              <div className="flex justify-between gap-3">
                <span className="truncate">{it.name}</span>
                <span className={it.status === "error" ? "text-red-600 dark:text-red-400" : "opacity-70"}>
                  {it.status === "waiting" && "Waiting…"}
                  {it.status === "uploading" && `${Math.round(it.progress * 100)}%`}
                  {it.status === "done" && "Uploaded"}
                  {it.status === "error" && "Not uploaded"}
                </span>
              </div>
              {it.status === "uploading" && (
                <div className="mt-1 h-1.5 rounded bg-black/10 dark:bg-white/15">
                  <div className="h-1.5 rounded bg-blue-600" style={{ width: `${it.progress * 100}%` }} />
                </div>
              )}
              {it.message && <p className="text-red-600 dark:text-red-400">{it.message}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
