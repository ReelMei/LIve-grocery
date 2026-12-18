interface OtpModalProps {
    setOtpModal: (otpModal: string | null) => void;
    otp: string;
    setOtp: (otp: string) => void;
    handleComplete: () => void;
    submitting: boolean;
    error?: string;
}

export default function OtpModal({
    setOtpModal,
    otp,
    setOtp,
    handleComplete,
    submitting,
    error,
}: OtpModalProps) {
    const close = () => {
        if (submitting) return;
        setOtpModal(null);
        setOtp("");
    };

    return (
        <>
            <div className="fixed inset-0 bg-black/40 z-50" onClick={close} />
            <div className="fixed inset-0 z-50 flex-center p-4">
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="delivery-otp-modal-title"
                    className="bg-white rounded-2xl p-6 w-full max-w-sm animate-fade-in shadow-lg"
                >
                    <h2 id="delivery-otp-modal-title" className="text-lg font-semibold text-app-green mb-2">
                        Enter Delivery OTP
                    </h2>
                    <p className="text-sm text-zinc-500 mb-4">
                        Ask the customer for the 6-digit OTP shown on their order tracking page.
                    </p>

                    <label htmlFor="delivery-otp-input" className="sr-only">
                        6-digit Delivery OTP
                    </label>
                    <input
                        id="delivery-otp-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="000000"
                        className="w-full px-4 py-3 text-center text-2xl font-mono tracking-[0.5em] rounded-xl border border-app-border focus:border-app-green outline-none mb-3"
                    />

                    {error && (
                        <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-4">
                            {error}
                        </p>
                    )}

                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={close}
                            disabled={submitting}
                            className="flex-1 py-2.5 text-sm font-medium text-zinc-600 bg-zinc-100 rounded-xl hover:bg-zinc-200 transition-colors disabled:opacity-50"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleComplete}
                            disabled={otp.length !== 6 || submitting}
                            className="flex-1 py-2.5 text-sm font-medium text-white bg-green-600 rounded-xl hover:bg-green-700 transition-colors disabled:opacity-50"
                        >
                            {submitting ? "Verifying..." : "Confirm Delivery"}
                        </button>
                    </div>
                </div>
            </div>
        </>
    );
}
