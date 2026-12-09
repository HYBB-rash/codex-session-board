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
                    请选择{props.label}
                </span>
            )}
        </>
    );
}
