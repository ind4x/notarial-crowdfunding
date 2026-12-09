import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import type { CertificatePayload } from "../types/protocol";

// Sanzo Wada Palette ID 179 — Cobalt & Ochre
const COLORS = {
  canvas: [248, 250, 252] as const, // #f8fafc
  slate: [28, 66, 134] as const, // #1c4286 (Deep Lyons Blue)
  sienna: [201, 122, 43] as const, // #c97a2b (Accessible Ochre)
  ivory: [243, 162, 87] as const, // #f3a257 (Golden Yellow)
  ivorySoft: [240, 244, 250] as const, // #f0f4fa
  olive: [15, 118, 110] as const, // #0f766e (Verified Teal)
  ink: [15, 27, 51] as const, // #0f1b33
  inkMuted: [75, 92, 122] as const, // #4b5c7a
  rule: [203, 213, 225] as const,
};

export function buildVerificationUrl(
  payload: Pick<CertificatePayload, "campaignAddress" | "holderAddress" | "legalDocCid" | "txHash">
): string {
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://localhost:5173";

  const params = new URLSearchParams({
    campaign: payload.campaignAddress,
    holder: payload.holderAddress,
    cid: payload.legalDocCid,
    tx: payload.txHash,
  });

  return `${origin}/verify?${params.toString()}`;
}

function formatIssuedDate(isoOrRaw: string): string {
  const parsed = new Date(isoOrRaw);
  if (Number.isNaN(parsed.getTime())) {
    return isoOrRaw;
  }
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "long",
    timeStyle: "medium",
    timeZone: "UTC",
  }).format(parsed) + " UTC";
}

function sanitizeFilenameSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "acte";
}

export async function generateShareCertificatePdf(
  payload: CertificatePayload
): Promise<jsPDF> {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;

  const verifyUrl = buildVerificationUrl(payload);
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
    width: 240,
    margin: 1,
    color: {
      dark: "#34454c",
      light: "#faf9f6",
    },
  });

  // Architectural paper canvas
  doc.setFillColor(...COLORS.canvas);
  doc.rect(0, 0, pageWidth, pageHeight, "F");

  // Outer institutional double frame
  doc.setDrawColor(...COLORS.slate);
  doc.setLineWidth(0.7);
  doc.rect(10, 10, pageWidth - 20, pageHeight - 20);

  doc.setDrawColor(...COLORS.sienna);
  doc.setLineWidth(0.25);
  doc.rect(12.2, 12.2, pageWidth - 24.4, pageHeight - 24.4);

  // Header band
  doc.setFillColor(...COLORS.slate);
  doc.rect(margin, margin, contentWidth, 34, "F");

  doc.setFillColor(...COLORS.sienna);
  doc.rect(margin, margin + 34, contentWidth, 1.6, "F");

  doc.setTextColor(250, 249, 246);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("ACTECHAIN  |  REGISTRE NOTARIAL DE PARTS SOCIALES ERC-1155", margin + 8, margin + 10);

  doc.setFont("times", "bold");
  doc.setFontSize(20);
  doc.text("Certificat de Detention de Parts", margin + 8, margin + 21);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...COLORS.ivory);
  doc.text(
    "Attestation cryptographique verifiable sur la blockchain Ethereum et ancree sur IPFS",
    margin + 8,
    margin + 28.5
  );

  // Certified olive status strip
  let y = margin + 43;
  doc.setFillColor(...COLORS.ivorySoft);
  doc.setDrawColor(...COLORS.ivory);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, y, contentWidth, 14, 2, 2, "FD");

  doc.setFillColor(...COLORS.olive);
  doc.circle(margin + 7, y + 7, 2, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...COLORS.olive);
  doc.text("ACTE AUTHENTIFIE ON-CHAIN", margin + 12, y + 6.2);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.inkMuted);
  doc.text(`Date d'emission : ${formatIssuedDate(payload.issuedAt)}`, margin + 12, y + 11.2);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...COLORS.slate);
  doc.text(`Campagne #${payload.campaignId}`, pageWidth - margin - 6, y + 8.5, { align: "right" });

  // Campaign title & key figures
  y += 22;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.sienna);
  doc.text("OBJET DE L'INVESTISSEMENT", margin, y);

  y += 6.5;
  doc.setFont("times", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...COLORS.ink);
  const titleLines = doc.splitTextToSize(payload.campaignTitle || `Campagne #${payload.campaignId}`, contentWidth) as string[];
  doc.text(titleLines, margin, y);
  y += titleLines.length * 6.5 + 4;

  // Holder & shares summary boxes
  const boxGap = 6;
  const leftBoxWidth = contentWidth * 0.64 - boxGap / 2;
  const rightBoxWidth = contentWidth * 0.36 - boxGap / 2;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...COLORS.rule);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, y, leftBoxWidth, 25, 2, 2, "FD");
  doc.roundedRect(margin + leftBoxWidth + boxGap, y, rightBoxWidth, 25, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.inkMuted);
  doc.text("TITULAIRE VERIFIE KYC (PORTEFEUILLE)", margin + 5, y + 7);

  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...COLORS.ink);
  const holderLines = doc.splitTextToSize(payload.holderAddress, leftBoxWidth - 10) as string[];
  doc.text(holderLines, margin + 5, y + 14);

  const rightBoxX = margin + leftBoxWidth + boxGap;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.inkMuted);
  doc.text("PARTS DETENUES (ERC-1155)", rightBoxX + 5, y + 7);

  doc.setFont("times", "bold");
  doc.setFontSize(18);
  doc.setTextColor(...COLORS.slate);
  doc.text(`${payload.shares}`, rightBoxX + 5, y + 18);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.inkMuted);
  doc.text("parts sociales", rightBoxX + rightBoxWidth - 5, y + 18, { align: "right" });

  // Audit trail section
  y += 34;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.sienna);
  doc.text("REFERENCES CRYPTOGRAPHIQUES ET ANCRAGE ON-CHAIN", margin, y);

  y += 3;
  doc.setDrawColor(...COLORS.rule);
  doc.setLineWidth(0.3);
  doc.line(margin, y, pageWidth - margin, y);

  const auditRows: Array<{ label: string; value: string }> = [
    { label: "Contrat InvestmentCampaign", value: payload.campaignAddress },
    { label: "Identifiant de token ERC-1155", value: `Token ID #${payload.campaignId}` },
    { label: "Dossier juridique chiffre (CID IPFS)", value: payload.legalDocCid || "Non renseigne" },
    { label: "Empreinte de transaction (Tx Hash)", value: payload.txHash || "Verification d'etat courant" },
  ];

  y += 6;
  for (const row of auditRows) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...COLORS.inkMuted);
    doc.text(row.label, margin, y);

    y += 4.5;
    doc.setFont("courier", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...COLORS.ink);
    const wrappedVal = doc.splitTextToSize(row.value, contentWidth) as string[];
    doc.text(wrappedVal, margin, y);
    y += wrappedVal.length * 4.2 + 4.5;
  }

  // Verification QR block
  y = Math.max(y + 2, 188);
  const qrBlockHeight = 56;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...COLORS.slate);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, y, contentWidth, qrBlockHeight, 2.5, 2.5, "FD");

  const qrSize = 44;
  doc.addImage(qrDataUrl, "PNG", margin + 6, y + 6, qrSize, qrSize);

  const textColX = margin + qrSize + 13;
  const textColW = contentWidth - qrSize - 19;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...COLORS.slate);
  doc.text("Verification publique sans portefeuille", textColX, y + 12);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.inkMuted);
  const qrExplain = doc.splitTextToSize(
    "Scannez ce QR code ou ouvrez le lien ci-dessous pour verifier en temps reel le solde ERC-1155 du titulaire, le statut KYC dans IdentityRegistry et l'integrite du CID juridique sur le contrat de campagne.",
    textColW
  ) as string[];
  doc.text(qrExplain, textColX, y + 18.5);

  doc.setFont("courier", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(...COLORS.sienna);
  const urlLines = doc.splitTextToSize(verifyUrl, textColW) as string[];
  doc.text(urlLines.slice(0, 4), textColX, y + 36);

  // Legal attestation footer
  const footerY = pageHeight - 31;
  doc.setDrawColor(...COLORS.rule);
  doc.setLineWidth(0.25);
  doc.line(margin, footerY, pageWidth - margin, footerY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(...COLORS.inkMuted);
  const legalNotice = doc.splitTextToSize(
    "Ce document constitue un extrait certifie genere cote client a partir de l'etat public de la blockchain. En cas de divergence, seul l'etat canonique des contrats IdentityRegistry, InvestmentShares et InvestmentCampaign fait foi. Les pieces juridiques associees au CID restent chiffrees en AES-256-GCM / RSA-OAEP-2048.",
    contentWidth
  ) as string[];
  doc.text(legalNotice, margin, footerY + 5);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(...COLORS.slate);
  doc.text("ACTECHAIN — PROTOCOLE DE FINANCEMENT PARTICIPATIF NOTARIE", margin, pageHeight - 15.5);
  doc.text("PAGE 1 / 1", pageWidth - margin, pageHeight - 15.5, { align: "right" });

  return doc;
}

export async function downloadShareCertificatePdf(
  payload: CertificatePayload
): Promise<void> {
  const doc = await generateShareCertificatePdf(payload);
  const campaignPart = sanitizeFilenameSegment(payload.campaignId);
  const holderPart = sanitizeFilenameSegment(payload.holderAddress.slice(0, 10));
  doc.save(`ActeChain-Certificat-Campagne-${campaignPart}-${holderPart}.pdf`);
}
