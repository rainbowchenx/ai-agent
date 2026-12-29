import type { ReactNode, ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      data-settings-section={id}
      className="overflow-hidden rounded-[19.2px] border border-[var(--border)] bg-[var(--content-bg)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
    >
      <header className="border-b border-[var(--border)] px-7 pb-[25px] pt-6">
        <h2 className="text-[20px] font-bold tracking-[-0.2px] text-[var(--foreground)]">
          {title}
        </h2>
        <p className="mt-1.5 text-sm text-[var(--muted-foreground)]">{description}</p>
      </header>
      <div className="space-y-5 px-7 py-6">{children}</div>
    </section>
  );
}

export function SettingsLabel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("text-[13px] font-medium text-[var(--foreground)]", className)}>
      {children}
    </div>
  );
}

export function SettingsField({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block space-y-2", className)}>
      <SettingsLabel>{label}</SettingsLabel>
      {children}
      {hint ? <p className="text-xs text-[var(--muted-foreground)]">{hint}</p> : null}
    </label>
  );
}

export function settingsControlClassName(extra?: string) {
  return cn(
        "h-10 w-full rounded-[19.2px] border border-[var(--border)] bg-[var(--content-bg)] px-[15px] text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)] focus-visible:ring-1 focus-visible:ring-[var(--ring)]",
    extra,
  );
}

export function SettingsPrimaryButton(
  props: ButtonHTMLAttributes<HTMLButtonElement>,
) {
  const { className, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        "inline-flex h-10 items-center justify-center rounded-full bg-[var(--primary)] px-5 text-sm font-medium text-[var(--primary-foreground)] shadow disabled:opacity-50",
        className,
      )}
    />
  );
}

export function SettingsGhostButton(
  props: ButtonHTMLAttributes<HTMLButtonElement>,
) {
  const { className, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        "inline-flex h-8 items-center justify-center rounded-full bg-[var(--secondary)] px-3.5 text-[13px] font-bold text-[var(--foreground)] shadow disabled:opacity-50",
        className,
      )}
    />
  );
}
