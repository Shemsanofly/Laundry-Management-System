/** Shapes the portal and the staff service-desk screens read (from @linenflow/shared). */
export type {
  CollectionRequestDto,
  ComplaintDetailDto,
  ComplaintMessageDto,
  ComplaintSummaryDto as ComplaintDto,
  PortalAccountDto,
  PortalAgreementDto,
  PortalBalanceDto,
  PortalCreditNoteDto,
  PortalDeliveryDto,
  PortalInvoiceDto,
  PortalIssueDto,
  PortalMonthlyReportDto,
  PortalOrderDetailDto,
  PortalOrderSummaryDto,
  PortalOverviewDto,
  PortalPaymentDto,
  PortalUserDto,
} from '@linenflow/shared';

export type DeliveryConfirmation = 'CONFIRMED' | 'DISPUTED';
