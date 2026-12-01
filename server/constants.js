export const ADMIN_ROLE = "Admin";
export const SELLER_ROLE = "Seller";
export const CUSTOMER_ROLE = "Buyer";

export const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;
export const PAYMENT_RESERVATION_MS = 30 * 60 * 1000;

export const asyncHandler = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

export const clientError = (message, statusCode = 400) =>
  Object.assign(new Error(message), { statusCode });

export const isPositiveInteger = (value) =>
  Number.isSafeInteger(Number(value)) && Number(value) > 0;
