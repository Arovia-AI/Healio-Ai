import { NextRequest, NextResponse } from 'next/server';
import { CheckoutService } from '@/lib/ecommerce/services/checkoutService';
import { AroviaPharmacyAdapter } from '@/lib/ecommerce/fulfillment/vaidyanathAdapter';

const aroviaAdapter = new AroviaPharmacyAdapter();
const checkoutService = new CheckoutService(aroviaAdapter);

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const order = checkoutService.getOrder(id);

    if (!order) {
      return NextResponse.json(
        { success: false, error: `Order ${id} not found.` },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      order
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to retrieve order';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const transactionId = body.transactionId || `TXN-${Date.now()}`;

    const order = await checkoutService.confirmPaymentAndDispatch(id, transactionId);

    return NextResponse.json({
      success: true,
      order,
      message: 'Payment confirmed and automated supplier dropship dispatched successfully.'
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Payment confirmation failed';
    return NextResponse.json(
      { success: false, error: message },
      { status: 400 }
    );
  }
}
