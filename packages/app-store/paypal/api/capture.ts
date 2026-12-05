import { findPaymentCredentials } from "@calcom/app-store/paypal/api/webhook";
import Paypal from "@calcom/app-store/paypal/lib/Paypal";
import { IS_PRODUCTION } from "@calcom/lib/constants";
import prisma from "@calcom/prisma";
import type { NextApiRequest, NextApiResponse } from "next";
import z from "zod";

const bookingUidSchema = z
  .string()
  .max(255)
  .regex(/^[A-Za-z0-9_-]+$/);

const captureRequestSchema = z.object({
  bookingUid: bookingUidSchema,
  token: z.string(),
});

type PaypalPaymentStatus = "success" | "failed";

function getBookingRedirectUrl(bookingUid: string, status: PaypalPaymentStatus) {
  const searchParams = new URLSearchParams({ paypalPaymentStatus: status });
  return `/booking/${encodeURIComponent(bookingUid)}?${searchParams.toString()}`;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const parsedBookingUid = bookingUidSchema.safeParse(req.query.bookingUid);
  if (!parsedBookingUid.success) {
    return res.status(400).json({ message: "Invalid bookingUid" });
  }
  const bookingUid = parsedBookingUid.data;

  try {
    if (req.method !== "GET") {
      throw new Error("Invalid method");
    }

    const parseRequest = captureRequestSchema.safeParse(req.query);
    if (!parseRequest.success) {
      throw new Error("Request is malformed");
    }

    const { token } = parseRequest.data;

    const booking = await prisma.booking.findUnique({
      where: {
        uid: bookingUid,
      },
      select: {
        id: true,
        userId: true,
      },
    });

    if (!booking) {
      throw new Error("Booking not found");
    }

    const credentials = await findPaymentCredentials(booking?.id);

    if (!credentials) {
      throw new Error("Credentials not found");
    }

    const paypalClient = new Paypal(credentials);

    const capture = await paypalClient.captureOrder(token);

    if (!capture) {
      return res.redirect(getBookingRedirectUrl(bookingUid, "failed"));
    }
    if (!IS_PRODUCTION) {
      // For cal.dev, paypal sandbox doesn't send webhooks
      const updateBooking = prisma.booking.update({
        where: {
          uid: bookingUid,
        },
        data: {
          paid: true,
        },
      });
      const updatePayment = prisma.payment.update({
        where: {
          id: booking?.id,
        },
        data: {
          success: true,
        },
      });
      await Promise.all([updateBooking, updatePayment]);
    }
    return res.redirect(getBookingRedirectUrl(bookingUid, "success"));
  } catch (_err) {
    return res.redirect(getBookingRedirectUrl(bookingUid, "failed"));
  }
}
