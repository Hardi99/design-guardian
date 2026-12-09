import { useEffect } from 'preact/hooks';

// Confirmation d'une action sans retour (ex. supprimer une version). Échap = annuler.
export function ConfirmDialog({ text, confirm, busy, error, onConfirm, onCancel }: {
  text: string; confirm: string; busy?: boolean; error?: string | null; onConfirm: () => void; onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);
  return (
    <div class="fixed inset-0 z-50 bg-dg-bg/80 flex items-center justify-center p-4">
      <div role="alertdialog" aria-modal="true" aria-label={confirm} class="w-full p-4 bg-dg-raised border border-dg-border rounded-dg shadow-xl flex flex-col gap-3">
        <p class="text-[13px] leading-snug">{text}</p>
        {error && <p role="alert" class="text-dg-danger text-[11px]">{error}</p>}
        <div class="flex gap-2 justify-end">
          <button class="btn-secondary" onClick={onCancel} disabled={busy}>Annuler</button>
          <button class="btn-primary bg-dg-danger border-dg-danger" onClick={onConfirm} disabled={busy}>{busy ? 'Suppression…' : confirm}</button>
        </div>
      </div>
    </div>
  );
}
