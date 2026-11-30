import { adminAction } from '../../middlewares/permission';
import express from 'express';
import { userController } from './user.controller';
import rolesRoutes from './role/roles.routes';
import userLogRouters from './logs/logs.routes';
import { validateParamId } from '../../middlewares/validate';
import { userValidator } from './user.validator';
import { validate } from '../../middlewares/validator.middleware';
import { userProfileController } from './user-profile.controller';

export default (router: express.Router) => {
    const userRouter = express.Router();
    userRouter.patch('/profile', userProfileController.updateProfile);
    rolesRoutes(userRouter);
    userLogRouters(userRouter);
    userRouter.get('/', userController.getUsers);
    userRouter.get('/:id', validateParamId, userController.getUser);
    userRouter.get('/location/:id', validateParamId, userController.getLocationWiseUsers);
    userRouter.post('/', adminAction('users', 'add'), userValidator, validate, userController.createUser);
    userRouter.post('/change-password', userController.updatePasswordUser);
    userRouter.put('/:id', adminAction('users', 'edit'), validateParamId, userController.updateUser);
    userRouter.patch('/:id', adminAction('users', 'edit'), validateParamId, userController.updateUser);
    userRouter.delete('/:id', adminAction('users', 'delete'), validateParamId, userController.removeUser);
    router.use('/users', userRouter);
}

