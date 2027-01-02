import { barMarksFromPdfBytes, pdfBytesFromDataUrl } from "@/lib/vision/pdfBendingText"
import { steelScheduleFromPdfBytes } from "@/lib/vision/pdfSteelSchedule"
import { steelGaFromPdfBytes } from "@/lib/vision/steelGaTakeoff"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}))
    const bytes = pdfBytesFromDataUrl(body?.dataUrl)
    if (!bytes) {
      return Response.json(
        { marks: [], error: "no-bytes", dataUrlLength: String(body?.dataUrl || "").length },
        { headers: { "Cache-Control": "no-store" } },
      )
    }
    const byteLength = bytes.length
    const marks = await barMarksFromPdfBytes(bytes)
    const steel = marks.length >= 4 ? { priced: [], notes: "" } : await steelScheduleFromPdfBytes(bytes)
    const ga = marks.length >= 4 || (steel.priced || []).length >= 4 ? { members: [] } : await steelGaFromPdfBytes(bytes)
    return Response.json(
      { marks, steelRows: steel.priced || [], steelNotes: steel.notes || "", ga, byteLength },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (error) {
    return Response.json({ marks: [], error: String(error?.message || error) }, { headers: { "Cache-Control": "no-store" } })
  }
}
