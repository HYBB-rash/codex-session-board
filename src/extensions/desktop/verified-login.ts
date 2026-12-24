type LoginState = {
    authMethod?: string;
    authLoading?: boolean;
    accountLoading?: boolean;
    hasChatGptToken?: boolean;
    authenticatedAccountId?: string;
    accountId?: string;
    userId?: string;
};

export function signedIn(state: unknown, user: unknown, account: unknown) {
    const login = state as LoginState | undefined;
    return (
        login?.authMethod === "chatgpt" &&
        !login.authLoading &&
        !login.accountLoading &&
        login.hasChatGptToken !== false &&
        login.userId === user &&
        login.authenticatedAccountId === account &&
        login.accountId === account
    );
}
