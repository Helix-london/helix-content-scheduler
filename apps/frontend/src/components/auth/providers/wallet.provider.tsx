// No connection, challenge or authentication requests.
export default function WalletProvider() {
  return (
    <button type="button" disabled className="flex-1 cursor-not-allowed opacity-70">
      Wallet sign-in unavailable
    </button>
  );
}
