import express from 'express';
import orderRoutes from './order/order.routes';
import requestRoutes from './request/request.routes';
import instructionsRoutes from './instruction/instruction.routes';
import procedureRoutes from './procedure/procedure.routes';
import orderTemplateRoutes from './orderTemplate/orderTemplate.routes';
import { hasAccountFeature, hasAnyAccountFeature } from '../middlewares/permission';

export default (): express.Router => {
  const router = express.Router();
  router.use('/orders', hasAccountFeature('work_order'));
  orderRoutes(router);
  router.use('/order-templates', hasAccountFeature('work_order_templates'));
  orderTemplateRoutes(router);
  router.use('/requests', hasAccountFeature('work_request'));
  requestRoutes(router);
  router.use('/instructions', hasAnyAccountFeature(['asset', 'location', 'work_order']));
  instructionsRoutes(router);
  router.use('/procedures', hasAccountFeature('procedures'));
  procedureRoutes(router);
  return router;
};
