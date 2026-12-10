// Membership fee and how members pay it. Agreed on the 16 Nov 2026 call:
// 3,600 INR a year, paid by UPI QR or bank transfer after an admin approves
// the application. There is no payment gateway yet (Phase 2).
export const MEMBERSHIP_FEE_INR = 3600;
export const MEMBERSHIP_FEE_LABEL = "₹3,600 a year";

// Sent by Sachin on the MCAC WhatsApp group on 17 Nov 2026. MCAC corrected the
// UPI ID and the QR on 9 Dec 2026. These are shown to members on purpose; they
// are not secrets. While a value is null the page tells members that MCAC
// sends the details by WhatsApp.
//
// The QR image (public/payment/mcac-upi-qr.jpg) holds this exact text, read
// from the QR that MCAC sent. To change the UPI ID, make a new image too:
// upi://pay?ver=01&mode=01&purpose=00&mc=0000&qrMedium=02&pa=9869276762.2@hdfc&pn=MARATHI CORPORATE ADVISORY COLLECTIVE
export const PAYMENT_DETAILS: {
  qrImagePath: string | null;
  accountName: string | null;
  bankName: string | null;
  accountType: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  branch: string | null;
  upiId: string | null;
} = {
  qrImagePath: "/payment/mcac-upi-qr.jpg",
  accountName: "MARATHI CORPORATE ADVISORY COLLECTIVE",
  bankName: "HDFC Bank",
  accountType: "Current account",
  accountNumber: "50200126865030",
  ifsc: "HDFC0000047",
  branch: "Malad West Orlem, 400095",
  upiId: "9869276762.2@hdfc",
};

// After paying, the member sends the payment screenshot to this person. MCAC
// then marks the account as paid, which sends the confirmation email.
export const PAYMENT_PROOF_CONTACT = {
  name: "Sachin Kelkar",
  whatsapp: "9833561421", // Indian mobile number: a wa.me link needs 91 first
  email: "sachinke@gmail.com",
};
