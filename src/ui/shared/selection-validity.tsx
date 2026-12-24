import { dropdown } from "../../i18n/dropdown";
export function SelectionValidity(props: {
    id: string;
    label: string;
    required: boolean;
    disabled: boolean;
    valid: boolean;
    invalid: boolean;
    onInvalid(): void;
}) {
    return (
        <>
            {props.required && (
                <input
                    type="text"
                    hidden
                    disabled={props.disabled}
                    required
                    value={props.valid ? "1" : ""}
                    {...{
                        onInvalid: (event: Event) => {
                            event.preventDefault();
                            props.onInvalid();
                        },
                    }}
                />
            )}
            {props.invalid && (
                <span class="dropdown-error" id={`${props.id}-error`} role="alert">
                    {dropdown("required", { label: props.label })}
                </span>
            )}
        </>
    );
}
