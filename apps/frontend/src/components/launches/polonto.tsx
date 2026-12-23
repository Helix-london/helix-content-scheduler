export default function EditorUnavailable() {
  return (
    <button type="button" disabled className="mobile:hidden cursor-not-allowed text-xs opacity-70">
      Image editor unavailable
    </button>
  );
}
