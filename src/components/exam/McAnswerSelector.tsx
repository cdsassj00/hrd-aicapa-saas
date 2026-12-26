import { cn } from '@/lib/utils';
import { Check } from 'lucide-react';

interface McAnswerSelectorProps {
  options: { label: string; value: string }[];
  selected: string;
  onChange: (value: string) => void;
}

export default function McAnswerSelector({ options, selected, onChange }: McAnswerSelectorProps) {
  return (
    <div className="space-y-2.5">
      {options.map((opt, i) => {
        const isSelected = selected === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={isSelected}
            className={cn(
              "flex w-full items-center gap-3.5 rounded-[9px] border px-4 py-3.5 text-left text-[15px] transition-colors",
              isSelected ? "border-primary bg-sidebar-accent" : "border-input bg-card hover:bg-muted",
            )}
          >
            <span className={cn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[12.5px] font-semibold",
              isSelected ? "border-primary bg-primary text-primary-foreground" : "border-input text-muted-foreground",
            )}>
              {isSelected ? <Check className="h-3.5 w-3.5" strokeWidth={2.6} /> : (i + 1)}
            </span>
            <span className={cn("flex-1", isSelected && "font-semibold text-sidebar-accent-foreground")}>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
