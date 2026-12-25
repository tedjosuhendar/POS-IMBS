import { assertBranch, errorResponse, guard, ok, str } from "@/lib/api";
import { buildShiftReport } from "@/lib/shift-report";

/** Laporan X (shift terbuka) atau Z (shift tertutup) untuk dicetak. */
export async function GET(req: Request) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const url = new URL(req.url);
    const branchId = str(url.searchParams.get("branchId")) || user.branchId || "";
    const shiftId = str(url.searchParams.get("shiftId"));
    if (!branchId || !shiftId) throw new Error("Cabang dan shift wajib dipilih");
    assertBranch(user, branchId);
    const report = await buildShiftReport({ branchId, shiftId });
    return ok({ report });
  } catch (e) {
    return errorResponse(e);
  }
}
