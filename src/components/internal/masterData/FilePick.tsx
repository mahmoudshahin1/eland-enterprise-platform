import React, { useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { Button } from '../../ui';

/** Where a file is chosen or dropped: what was chosen, a hint, and beside "Choose file" the buttons that work on it. */
export const FilePick: React.FC<{
  label: string;
  /** The chosen file, or what to do. */
  text: React.ReactNode;
  hint?: React.ReactNode;
  accept: string;
  disabled?: boolean;
  chooseLabel?: string;
  /** "Choose file" is the main button of the screen. */
  primary?: boolean;
  onFile: (file: File) => void;
  children?: React.ReactNode;
}> = ({ label, text, hint, accept, disabled = false, chooseLabel = 'Choose file', primary = false, onFile, children }) => {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`grid justify-items-center gap-2 rounded-panel border-2 border-dashed px-4 py-6 text-center ${over ? 'border-brand-500 bg-tint' : 'border-line-strong bg-brand-surface'}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file && !disabled) onFile(file);
      }}
    >
      <FileUp className="h-7 w-7 text-brand-500" aria-hidden />
      <p className="max-w-full break-words text-[14px] font-semibold text-ink">{text}</p>
      {hint && <p className="eq-muted max-w-2xl">{hint}</p>}
      <input
        ref={input}
        type="file"
        accept={accept}
        aria-label={label}
        disabled={disabled}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // The same file can be chosen again after it was corrected.
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        <Button variant={primary ? 'primary' : 'secondary'} disabled={disabled} onClick={() => input.current?.click()}>{chooseLabel}</Button>
        {children}
      </div>
    </div>
  );
};
