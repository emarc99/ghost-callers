// Upload_Adapter: the browser glue behind "Load Your Own run.json".
//
// This is the only module of the upload feature that touches FileReader or a
// drag event. It hands the pure Upload_Parser (./upload.ts) nothing but the
// file size and the file text, and it shows only fixed status text, so no file
// name and no value read from the file ever reaches the page.
//
// DOM objects are touched only inside event handlers and FileReader callbacks,
// never at module load or during render, so `renderToStaticMarkup` can render
// a component that calls this hook in Node with no DOM library.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ChangeEventHandler, DragEvent, DragEventHandler } from "react";
import type { RunReport } from "@ghost-callers/report";
import { UI_CONFIG } from "../config.js";
import { UPLOAD_OK_MESSAGE, UPLOAD_REASON, parseRunFile, uploadErrorMessage } from "./upload.js";
import type { UploadResult } from "./upload.js";

/** What the Upload_Status region shows. */
export interface UploadStatus {
  readonly kind: "idle" | "ok" | "error";
  /** Fixed text only; empty when idle. Never a file name or a file value. */
  readonly message: string;
}

/** Spread onto the `<input type="file">` of the Upload_Picker. */
export interface UploadInputProps {
  readonly type: "file";
  readonly accept: ".json,application/json";
  readonly onChange: ChangeEventHandler<HTMLInputElement>;
}

/** Spread onto the Drop_Zone (`.replay__controls`). */
export interface UploadDropZoneProps {
  readonly onDragEnter: DragEventHandler<HTMLElement>;
  readonly onDragOver: DragEventHandler<HTMLElement>;
  readonly onDragLeave: DragEventHandler<HTMLElement>;
  readonly onDrop: DragEventHandler<HTMLElement>;
}

export interface UseFileUpload {
  readonly status: UploadStatus;
  /** True while a file is dragged over the Drop_Zone. */
  readonly dragActive: boolean;
  readonly inputProps: UploadInputProps;
  readonly dropZoneProps: UploadDropZoneProps;
}

type Handlers = Pick<UseFileUpload, "inputProps" | "dropZoneProps">;

const IDLE: UploadStatus = Object.freeze({ kind: "idle", message: "" });

const rejected = (reason: string): UploadResult => ({ ok: false, reason });

/** The status for a parser result, built only from the two fixed message sources. */
function statusFor(result: UploadResult): UploadStatus {
  return result.ok
    ? { kind: "ok", message: UPLOAD_OK_MESSAGE }
    : { kind: "error", message: uploadErrorMessage(result.reason) };
}

/** True when the drag carries files (not dragged text or a link). Reads only the type list, never a file. */
function carriesFiles(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer.types).includes("Files");
}

/**
 * The Upload_Adapter hook. `onAccept` runs only for an accepted file, at most
 * once per pick. Every pick, single-file drop and multi-file drop starts a new
 * pick id, so a read that finishes after a newer action, or after unmount, is
 * dropped and changes nothing.
 */
export function useFileUpload(onAccept: (report: RunReport) => void): UseFileUpload {
  const [status, setStatus] = useState<UploadStatus>(IDLE);
  const [dragActive, setDragActive] = useState(false);

  // Keep the newest callback, so a read that finishes later never calls a stale closure.
  const onAcceptRef = useRef(onAccept);
  useEffect(() => {
    onAcceptRef.current = onAccept;
  }, [onAccept]);

  // Stale-pick guard. The effect sets `mounted` in its body too, so a
  // StrictMode mount, cleanup and remount leaves it true.
  const pickId = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // dragenter and dragleave also fire when the pointer crosses a child of the
  // Drop_Zone, so a depth counter tells a real exit from a move between children.
  const dragDepth = useRef(0);

  // Built once per mount: the handlers close over refs and state setters only.
  const handlers = useMemo<Handlers>(() => {
    const finish = (id: number, result: UploadResult): void => {
      if (!(mounted.current && id === pickId.current)) return;
      if (result.ok) onAcceptRef.current(result.report);
      setStatus(statusFor(result));
    };

    const nextPick = (): number => {
      pickId.current += 1;
      return pickId.current;
    };

    // The one path for a picked file and a single dropped file.
    const readOne = (file: File): void => {
      const id = nextPick();
      const size = file.size;
      if (size > UI_CONFIG.upload.maxBytes) {
        // Size gate: the content is never read; the parser's size check gives the reason.
        finish(id, parseRunFile("", size, UI_CONFIG.upload));
        return;
      }
      const unreadable = (): void => finish(id, rejected(UPLOAD_REASON.unreadable));
      try {
        const reader = new FileReader();
        reader.onload = () => {
          const text = reader.result;
          if (typeof text === "string") finish(id, parseRunFile(text, size, UI_CONFIG.upload));
          else unreadable();
        };
        reader.onerror = unreadable;
        reader.onabort = unreadable;
        reader.readAsText(file);
      } catch {
        unreadable();
      }
    };

    const onChange = (event: ChangeEvent<HTMLInputElement>): void => {
      const input = event.target;
      // Take the File before clearing, since clearing the value empties `input.files`.
      const file = input.files?.item(0) ?? null;
      // Clear after every pick, so picking the same file again fires `change` again.
      input.value = "";
      if (file !== null) readOne(file);
    };

    const onDragEnter = (event: DragEvent<HTMLElement>): void => {
      event.preventDefault();
      dragDepth.current += 1;
      if (carriesFiles(event)) setDragActive(true);
    };

    const onDragOver = (event: DragEvent<HTMLElement>): void => {
      // Without preventDefault the browser refuses the drop. Only file drags show
      // the copy cursor; dragged text or links are refused.
      event.preventDefault();
      event.dataTransfer.dropEffect = carriesFiles(event) ? "copy" : "none";
    };

    const onDragLeave = (): void => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragActive(false);
    };

    const onDrop = (event: DragEvent<HTMLElement>): void => {
      event.preventDefault(); // keep the browser from opening the file itself
      dragDepth.current = 0;
      setDragActive(false);
      const files = event.dataTransfer.files;
      if (files.length > 1) {
        // Read none of them. This is a new action, so it also supersedes any read in flight.
        finish(nextPick(), rejected(UPLOAD_REASON.manyFiles));
        return;
      }
      const file = files.item(0);
      if (file !== null) readOne(file);
      // Zero files (a stray text or link drop): nothing to load, so nothing changes.
    };

    return {
      inputProps: { type: "file", accept: ".json,application/json", onChange },
      dropZoneProps: { onDragEnter, onDragOver, onDragLeave, onDrop },
    };
  }, []);

  return useMemo<UseFileUpload>(
    () => ({ status, dragActive, inputProps: handlers.inputProps, dropZoneProps: handlers.dropZoneProps }),
    [status, dragActive, handlers],
  );
}
