import './trash-button.css';

export function TrashButton({
  label,
  onClick,
  blocked,
}: {
  label: string;
  onClick: () => void;
  blocked?: string;
}) {
  return (
    <button
      type="button"
      className="shape-trash"
      disabled={!!blocked}
      title={blocked || label}
      aria-label={label}
      onClick={onClick}
    >
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3.5 6.5h17M9 6.5V4h6v2.5M6 6.5l1 14h10l1-14M10 10v7m4-7v7" />
      </svg>
    </button>
  );
}
