import { adminAction } from '../../../middlewares/permission';
import express from 'express';
import { rolesController } from './roles.controller';
import { validateParamId } from '../../../middlewares/validate';
import { createRoleValidator, updateRoleValidator } from './roles.validator';
import { validate } from '../../../middlewares/validator.middleware';

export default (router: express.Router) => {
    const roleRouter = express.Router();
    roleRouter.get('/', adminAction('permission', 'view'), rolesController.getAll);
    roleRouter.get('/self', rolesController.myRoleData);
    roleRouter.get('/:id', adminAction('permission', 'view'), validateParamId, rolesController.getDataById);
    roleRouter.post('/', adminAction('permission', 'add'), createRoleValidator, validate, rolesController.createRole);
    roleRouter.put('/:id', adminAction('permission', 'edit'), validateParamId, updateRoleValidator, validate, rolesController.updateRole);
    roleRouter.patch('/:id', adminAction('permission', 'edit'), validateParamId, updateRoleValidator, validate, rolesController.updateRole);
    roleRouter.delete('/:id', adminAction('permission', 'delete'), validateParamId, rolesController.removeRole);
    router.use('/roles', roleRouter);
}

