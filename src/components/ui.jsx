const INPUT_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-200 disabled:bg-slate-100 disabled:text-slate-400'

// Shared look for every card and panel: a 2px border that changes colour on hover and press,
// and a visible ring when a control inside has keyboard focus.
export const CARD_SURFACE =
  'rounded-xl border-2 border-slate-200 bg-white shadow-sm transition duration-200 hover:border-sky-500 active:border-sky-700 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-500 has-[:focus-visible]:ring-offset-2 motion-reduce:transition-none'

export function Card({ title, subtitle, children, className = '' }) {
  return (
    <section className={`p-5 ${CARD_SURFACE} ${className}`}>
      {title && (
        <header className="mb-4">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        </header>
      )}
      {children}
    </section>
  )
}

export function PageHeader({ title, description }) {
  return (
    <header className="mb-6">
      <h2 className="text-2xl font-semibold text-slate-900">{title}</h2>
      {description && <p className="mt-1 max-w-3xl text-sm text-slate-500">{description}</p>}
    </header>
  )
}

export function Button({ variant = 'outline', className = '', ...props }) {
  const styles =
    variant === 'primary'
      ? 'bg-sky-700 text-white border-sky-700 enabled:hover:bg-sky-800 enabled:hover:border-sky-900 enabled:active:bg-sky-900 enabled:active:border-sky-900'
      : 'bg-white text-slate-700 border-slate-300 enabled:hover:bg-sky-50 enabled:hover:border-sky-500 enabled:hover:text-sky-800 enabled:active:bg-sky-100 enabled:active:border-sky-600'
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center rounded-md border px-4 py-2 text-sm font-medium shadow-sm transition duration-150 ease-out enabled:active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none motion-reduce:enabled:active:scale-100 ${styles} ${className}`}
      {...props}
    />
  )
}

export function SelectField({ id, label, value, onChange, options, disabled }) {
  return (
    <label htmlFor={id} className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <select id={id} value={value} onChange={onChange} disabled={disabled} className={INPUT_CLASS}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function TextField({ id, label, value, onChange, placeholder, disabled, error, inputMode }) {
  return (
    <label htmlFor={id} className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <input
        id={id}
        type="text"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        disabled={disabled}
        inputMode={inputMode}
        aria-invalid={error ? true : undefined}
        className={INPUT_CLASS}
      />
      {error && <span className="mt-1 block text-xs text-rose-700">{error}</span>}
    </label>
  )
}

export function Field({ label, value, mono = false }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-slate-100 py-2 last:border-b-0">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className={`text-right text-sm font-medium text-slate-900 ${mono ? 'font-mono' : ''}`}>
        {value ?? '—'}
      </dd>
    </div>
  )
}

const NOTICE_STYLES = {
  error: 'border-rose-200 bg-rose-50 text-rose-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  info: 'border-sky-200 bg-sky-50 text-sky-900',
}

export function Notice({ type = 'info', children }) {
  return (
    <div role={type === 'error' ? 'alert' : 'status'} className={`rounded-md border px-4 py-3 text-sm ${NOTICE_STYLES[type]}`}>
      {children}
    </div>
  )
}
