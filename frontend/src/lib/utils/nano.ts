// Nano (XNO) address check for the payment QR code setting. The backend
// repeats it when it renders the code; this only gives early feedback in the form.
const ADDRESS = /^(nano|xrb)_[13][13456789abcdefghijkmnopqrstuwxyz]{59}$/;

export function isValidNanoAddress(raw?: string): boolean {
  return ADDRESS.test(
    String(raw ?? "")
      .trim()
      .toLowerCase(),
  );
}
