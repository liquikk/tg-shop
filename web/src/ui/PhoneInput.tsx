import { formatPhoneInput, localDigits } from '../../../shared/validate.ts';

/** Поле телефона с маской +7 (___) ___-__-__. Стирание работает по цифрам, а не по скобкам. */
export function PhoneInput({ value, onChange, onBlur, id }: { value: string; onChange: (v: string) => void; onBlur?: () => void; id?: string }) {
  return (
    <input
      id={id}
      className="input"
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      placeholder="+7 (___) ___-__-__"
      value={value}
      onChange={(e) => {
        const next = e.target.value;
        const prevDigits = localDigits(value);
        let digits = localDigits(next);
        // Стёрли скобку или дефис — значит, хотели стереть цифру перед ним
        if (next.length < value.length && digits === prevDigits) digits = digits.slice(0, -1);
        onChange(digits ? formatPhoneInput('+7' + digits) : '');
      }}
      onFocus={(e) => {
        if (!e.target.value) onChange('+7');
      }}
      onBlur={() => {
        if (value === '+7') onChange('');
        onBlur?.();
      }}
    />
  );
}
