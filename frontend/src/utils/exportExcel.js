import api from './api'

/**
 * Tải file Excel (.xlsx) từ API endpoint có responseType 'blob',
 * đồng thời giải mã lỗi chi tiết nếu backend trả về JSON error trong Blob.
 */
export async function downloadExcelFile(url, { params = {}, fallbackFilename = 'export.xlsx' } = {}) {
  try {
    const response = await api.get(url, {
      params,
      responseType: 'blob',
    })

    const disposition = response.headers?.['content-disposition'] || ''
    let filename = fallbackFilename
    const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';\n]+)["']?/i)
    if (match && match[1]) {
      filename = decodeURIComponent(match[1].trim())
    }

    const blob = new Blob([response.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const blobUrl = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = blobUrl
    link.setAttribute('download', filename)
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1500)
  } catch (err) {
    let errorMsg = 'Không thể xuất file Excel. Vui lòng thử lại!'
    const status = err?.response?.status
    const resData = err?.response?.data
    if (resData instanceof Blob) {
      try {
        const text = await resData.text()
        const parsed = JSON.parse(text)
        errorMsg = parsed?.detail || parsed?.message || parsed?.error || errorMsg
      } catch {
        if (status) {
          errorMsg = `Không thể xuất file Excel (HTTP ${status}).`
        }
      }
    } else if (resData?.detail) {
      errorMsg = resData.detail
    } else if (err?.message) {
      errorMsg = `${errorMsg} (${err.message})`
    }
    throw new Error(errorMsg, { cause: err })
  }
}

