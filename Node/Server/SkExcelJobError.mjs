// Plain text shown when an Excel conversion fails.
// rc comes from skexcel_convert / callMain:
//   1 import or export refused the file
//   2 path missing
//   3 C++ exception (usually a damaged file)
//   4 unknown C++ exception
//  -2 the JS glue threw
//  -3 the worker process died

export function excelJobError(type, rc) {
  const exporting = type === 'export';
  if (rc === 2) {
    return exporting
      ? 'The workbook to export was not found.'
      : 'The Excel file was not found.';
  }
  if (rc === -3) {
    return 'The converter stopped unexpectedly. Please try again.';
  }
  if (rc === -2) {
    return exporting
      ? 'Excel export failed. Please try again.'
      : 'Excel import failed. Please try again.';
  }
  if (exporting) {
    return 'This workbook could not be saved as an Excel file.';
  }
  return 'This Excel file could not be read. It may be damaged or not a real .xlsx file.';
}
